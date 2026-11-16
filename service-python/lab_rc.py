"""Reservoir Computing 성능 시뮬레이션 (웹 버전 service/src/rc/rc.ts와 같은 계산).

측정한 τ(또는 가상 설계 τ)로 OECT 반응을 시뮬레이션하고 MC와 NARMA10 NRMSE를 계산한다.
계산 엔진은 노트북과 같은 oect_engine.py를 그대로 쓴다. 난수 키도 웹 버전과 같아서 같은 입력이면 같은 숫자가 나온다.
실측 성능이 아니라 "τ 분포를 넣은 시뮬레이션 성능"이다.
"""
import math
import time

import numpy as np
from scipy import stats

import oect_engine as E

RC_VERSION = 'oect-sim depletion engine (Landry 2024 식, Vp=+0.6 V) · ridge 판독 · MC 지연 1–20 · NARMA10 · Python'


def jround(x):
    """JavaScript Math.round와 같은 반올림 (0.5는 위로). 난수 키를 웹 버전과 맞추려고 쓴다."""
    return int(math.floor(x + 0.5))


def mean(a):
    s = 0.0
    for v in a:
        s += v
    return s / len(a)


def ci95(a):
    if len(a) < 2:
        return None
    m = mean(a)
    sd = math.sqrt(sum((v - m) ** 2 for v in a) / (len(a) - 1))
    return float(stats.t.ppf(0.975, min(len(a) - 1, 59))) * sd / math.sqrt(len(a))


def stat(a):
    a = [float(v) for v in a]
    return {'mean': mean(a), 'ci': ci95(a), 'values': a}


def matched_ideal(tau):
    """같은 소자 수·같은 범위의 로그 등간격 집단 (노트북의 matched_ideal을 소자 수 N에 맞게 일반화)."""
    tau = np.asarray(tau, float)
    return np.exp(np.linspace(np.log(tau.min()), np.log(tau.max()), len(tau)))


def eval_once(tau, noise_pct, key, with_narma):
    """한 τ 집단을 노이즈 실현 하나로 평가한다 (실제 집단 + 같은 범위 이상 집단, 같은 노이즈 키)."""
    lvl = noise_pct / 100
    out = {}
    for k, t in (('real', np.asarray(tau, float)), ('ideal', matched_ideal(tau))):
        xb = E.add_noise(E.run_oect(E.BIN, t, gate_scale=0.2), lvl, E.REF_SD_BIN, list(key) + [1])
        out[k + 'Mc'] = float(E.score_mc(xb)[0])
        if with_narma:
            xn = E.add_noise(E.run_oect(E.NARMA_U, t, gate_scale=0.4), lvl, E.REF_SD_NARMA, list(key) + [2])
            out[k + 'Narma'] = float(E.score_narma(xn))
    return out


def collect(rows, taus_for_gap):
    g = [E.gap_stats(np.asarray(t, float)) for t in taus_for_gap]
    pick = lambda k: [r[k] for r in rows if k in r]
    return {
        'n': len(taus_for_gap[0]),
        'spanRatio': mean([x['real_span'] for x in g]), 'maxGap': mean([x['max_gap_ratio'] for x in g]),
        'mc': stat(pick('realMc')), 'mcIdeal': stat(pick('idealMc')), 'ratio': stat([r['realMc'] / r['idealMc'] for r in rows]),
        'narma': stat(pick('realNarma')), 'narmaIdeal': stat(pick('idealNarma')),
    }


# ── 측정한 어레이 평가: τ는 고정, 판독 노이즈 실현만 시드마다 다르다 ──
def evaluate_measured(tau_s, noise_pct, seeds, salt):
    if len(tau_s) < 2:
        raise ValueError('유효 소자가 2개 이상이어야 한다')
    tau = np.asarray(tau_s, float)
    rows = [eval_once(tau, noise_pct, [9001, salt, s, len(tau_s), jround(noise_pct * 100)], True) for s in range(seeds)]
    return collect(rows, [tau])


# ── 가상 설계 ──
def centers(G, lo_s, hi_s):
    if G <= 1:
        return [math.sqrt(lo_s * hi_s)]
    return [math.exp(math.log(lo_s) + (math.log(hi_s) - math.log(lo_s)) * k / (G - 1)) for k in range(G)]


def design_taus(d, seed):
    counts, cs = d.get('counts'), d.get('centersS')
    actual = bool(counts and cs and len(counts) == len(cs))
    c = cs if actual else centers(d['G'], d['loS'], d['hiS'])
    k = counts if actual else [d['N'] // d['G'] + (1 if g < d['N'] % d['G'] else 0) for g in range(len(c))]
    out = np.array([c[g] for g in range(len(c)) for _ in range(k[g])], float)
    if d['cv'] > 0:
        s = E.cv_to_sigma(d['cv'])
        m = np.random.default_rng([7300, seed, len(out), d['G'], jround(d['cv'] * 1e4)]).lognormal(-0.5 * s * s, s, len(out))
        out = out * m
    return out


def evaluate_design(d, noise_pct, seeds, with_narma=True):
    taus, rows = [], []
    for s in range(seeds):
        t = design_taus(d, s)
        taus.append(t)
        rows.append(eval_once(t, noise_pct, [9002, s, d['N'], d['G'], jround(d['cv'] * 1e4), jround(noise_pct * 100)], with_narma))
    return collect(rows, taus)


# ── 설계 탐색: 지금 설계에서 소자 간 편차(CV)와 레시피 수(G)를 한 축씩 바꾼다 ──
def sweep(req):
    base, noise, seeds = req['base'], req['noisePct'], req['seeds']
    plan = [('base', 0, base),
            ('ref', base['N'], {'N': base['N'], 'G': base['N'], 'cv': 0, 'loS': base['loS'], 'hiS': base['hiS']})]
    plan += [('cv', v, {**base, 'cv': v}) for v in req['cvs'] if v != base['cv']]
    plan += [('G', v, {'N': base['N'], 'G': v, 'cv': base['cv'], 'loS': base['loS'], 'hiS': base['hiS']})
             for v in req['Gs'] if v != base['G'] and 1 <= v <= base['N']]
    res = [(axis, value, design, evaluate_design(design, noise, seeds, True)) for axis, value, design in plan]
    base_pt = next(p for a, _, _, p in res if a == 'base')
    ref = next(p for a, _, _, p in res if a == 'ref')
    rows = [{'axis': a, 'value': v, 'design': d, 'point': p} for a, v, d, p in res if a in ('cv', 'G')]
    rows += [{'axis': 'cv', 'value': base['cv'], 'design': base, 'point': base_pt},
             {'axis': 'G', 'value': base['G'], 'design': base, 'point': base_pt}]
    rows.sort(key=lambda r: (r['axis'].lower(), r['value']))      # 웹 버전 localeCompare와 같은 순서 (cv → G)
    g_rows = sorted([r for r in rows if r['axis'] == 'G'], key=lambda r: r['value'])
    g95 = next((r['value'] for r in g_rows if r['point']['mc']['mean'] >= 0.95 * ref['mc']['mean']), None)
    return {'request': req, 'base': base_pt, 'rows': rows, 'ref': ref, 'g95': g95, 'version': RC_VERSION,
            'createdAt': int(time.time() * 1000)}


# ── 레시피 추가 시뮬레이션: 측정한 τ에 새 소자(목표 τ × 편차)를 더했을 때 성능이 얼마나 바뀌나 ──
def evaluate_addition(base_tau_s, options, cv, noise_pct, seeds, salt):
    if len(base_tau_s) < 2:
        raise ValueError('유효 소자가 2개 이상이어야 한다')
    base = np.asarray(base_tau_s, float)
    sg = E.cv_to_sigma(cv)
    out = []
    for oi, o in enumerate(options):
        b_rows, a_rows, a_taus = [], [], []
        for s in range(seeds):
            if sg > 0:
                m = np.random.default_rng([7400, salt, oi, s, o['k'], jround(cv * 1e4)]).lognormal(-0.5 * sg * sg, sg, o['k'])
            else:
                m = np.ones(o['k'])
            t = np.concatenate([base, o['targetS'] * m])
            key = [9004, salt, s, jround(noise_pct * 100)]
            b_rows.append(eval_once(base, noise_pct, key, True))
            a_rows.append(eval_once(t, noise_pct, key, True))
            a_taus.append(t)
        out.append({'targetS': o['targetS'], 'k': o['k'], 'base': collect(b_rows, [base]), 'after': collect(a_rows, a_taus),
                    'dMc': stat([a['realMc'] - b['realMc'] for a, b in zip(a_rows, b_rows)]),
                    'dNarma': stat([a['realNarma'] - b['realNarma'] for a, b in zip(a_rows, b_rows)])})
    return out
