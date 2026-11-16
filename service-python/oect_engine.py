"""OECT 리저버 시뮬레이션 엔진.

노트북(OECT_full_simulation_depletion.ipynb)의 1–7단계 함수를 그대로 옮긴 모듈이다.
소자 모델은 공핍형이다: Landry et al.(2024)의 식과 파라미터를 쓰되 핀치오프 전압을 V_p = +0.6 V로 두고,
동작 영역을 겹치지 않게 판정한다(V1 ≥ Vp 차단, V_D ≤ V1 − Vp 포화, 나머지 선형).
난수 키 규칙도 노트북의 run_condition과 같아서, 같은 조건·같은 시드면 노트북 CSV와 같은 숫자가 나온다.
그림 그리는 코드와 실험 전체를 도는 반복문은 빼고, 웹 서버가 부를 두 함수(run_summary, g95_sweep)를 더했다.
"""
import numpy as np
from numba import njit

# ── 고정값: 선행 논문(Landry 계열 OECT 모델)의 기준 소자 ──
N = 30                          # 레저보어를 이루는 OECT 소자 수
TAU0 = 2.7e4 * 8.98e-7          # 기준 소자의 τ = Rg × Cg = 24.246 ms
SYMBOL_DT = 5e-3                # 입력 신호 한 칸(심볼)의 길이 = 5 ms
INTERNAL_DT = 2e-4              # 시뮬레이션 내부 계산 간격 = 0.2 ms
STEPS = int(round(SYMBOL_DT / INTERNAL_DT))   # 심볼 하나당 내부 계산 횟수 = 25번
N_LAYOUT = 10                   # 불균등/무작위 배치를 몇 가지 쓸지 (시드 번호 % 10으로 선택)
VBIAS, W_CH, L_CH = -0.5, 101e-6, 200e-6     # Landry et al. 2024, Table III
KP0, VP0 = 0.582e-3, +0.6       # 기준 소자의 이득 계수 Kp와 핀치오프 전압 Vp [V] (공핍형: 양수)
EQ_MARGIN = 0.02                # "동등" 판정 폭 (±2%)

KPVP_VARIANTS = ['tau', 'kp5', 'kp10', 'kp20', 'vp5', 'vp10', 'vp20', 'both5', 'both10', 'both20']
BETA_OF = {'beta-1': -1.0, 'beta-0.5': -0.5, 'beta+0.5': 0.5, 'beta+1': 1.0}
ALL_VARIANTS = KPVP_VARIANTS + list(BETA_OF)   # 순서 고정 (난수 키에 순서 번호가 들어감)
LAYOUTS = ['log', 'unequal', 'random']


# ════════ 1단계. 소자 집단 설계 ════════
UNEQUAL_PATTERNS = [('geom', .5), ('geom', .6), ('geom', .7), ('geom', .8), ('geom', 1.25),
                    ('geom', 1.5), ('geom', 1.75), ('geom', 2.0), ('alt', (1, 3)), ('alt', (3, 1))]


def make_centers(span, G, layout='log', layout_id=0):
    # 레시피 G개 각각의 설계 τ 값
    lo = np.log(TAU0 / np.sqrt(span))
    hi = np.log(TAU0 * np.sqrt(span))
    if G == 1:
        return np.array([TAU0])
    if layout == 'log' or G <= 2 or G == N:
        return np.exp(np.linspace(lo, hi, G))
    if layout == 'unequal':
        kind, par = UNEQUAL_PATTERNS[layout_id % len(UNEQUAL_PATTERNS)]
        k = np.arange(G - 1)
        w = par ** k if kind == 'geom' else np.array([par[j % 2] for j in k], float)
        x = np.concatenate([[0], np.cumsum(w)]) / w.sum()
        return np.exp(lo + (hi - lo) * x)
    if layout == 'random':
        rng = np.random.default_rng([5000, span, G, layout_id, 77])
        dmin = 0.25 * (hi - lo) / (G - 1)
        for _ in range(10000):
            x = np.sort(np.concatenate([[lo, hi], rng.uniform(lo, hi, G - 2)]))
            if np.diff(x).min() >= dmin:
                return np.exp(x)
    raise ValueError(f'알 수 없는 배치: {layout}')


def allocate(G):
    counts = np.full(G, N // G)
    counts[:N % G] += 1
    labels = np.repeat(np.arange(G), counts)
    return counts, labels


def design_tau(span, G, layout='log', layout_id=0):
    centers = make_centers(span, G, layout, layout_id)
    counts, labels = allocate(G)
    return centers[labels], labels, centers


# ════════ 2단계. 자연 편차 추가 ════════
def cv_to_sigma(cv):
    return float(np.sqrt(np.log1p(cv ** 2)))


def apply_d2d(tau_design, cv, rng):
    if cv == 0:
        return tau_design.copy()
    s = cv_to_sigma(cv)
    return tau_design * rng.lognormal(mean=-0.5 * s * s, sigma=s, size=len(tau_design))


def device_params(variant, rng):
    kp = np.full(N, KP0)
    vp = np.full(N, VP0)
    if variant == 'tau' or variant in BETA_OF:
        return kp, vp
    level = int(''.join(c for c in variant if c.isdigit())) / 100
    if variant.startswith(('kp', 'both')):
        s = cv_to_sigma(level)
        kp = KP0 * rng.lognormal(-0.5 * s * s, s, N)
    if variant.startswith(('vp', 'both')):
        vp = VP0 + rng.normal(0, level * abs(VP0), N)
    return kp, vp


def coupled_kp(variant, tau, kp):
    # 실험 4: Kp = KP0 × (τ / τ0)^β
    if variant not in BETA_OF:
        return kp
    return KP0 * (np.asarray(tau) / TAU0) ** BETA_OF[variant]


# ════════ 3단계. 신호 입력, 반응 계산 ════════
@njit(cache=True)
def simulate(symbols, tau, kp, vp, gate_scale, internal_dt, steps, Vbias, W, L):
    n = tau.shape[0]
    T = symbols.shape[0]
    v1 = np.zeros(n)
    vd = np.zeros(n)
    out = np.empty((T, n))
    R = 500.; Rg = 2.7e4
    a = R / (2 * Rg)
    for t in range(T):
        vg = gate_scale * symbols[t]
        for _ in range(steps):
            for i in range(n):
                b = kp[i] * W * R / L
                Vp = vp[i]
                v1[i] += internal_dt * (vg - v1[i]) / tau[i]
                base = Vbias + a * (vg - v1[i])
                x = v1[i] - Vp                                 # 공핍형에서는 보통 음수
                if x >= 0:                                     # 차단: 채널이 완전히 탈도핑되어 전류 없음
                    vd[i] = base
                else:
                    sat = base + (b / 2) * x * x               # 포화 영역 출력 (제곱 법칙)
                    if sat <= x:                               # 포화 조건 V_D ≤ V1 − Vp
                        vd[i] = sat
                    else:                                      # 선형 영역
                        delta = 2 * b * base + (b * x - 1) ** 2
                        if delta < 0: delta = 0.
                        vd[i] = -1 / b + x + np.sqrt(delta) / b
        for i in range(n):
            out[t, i] = vd[i]
    return out


@njit(cache=True)
def regime_counts(symbols, tau, kp, vp, gate_scale, internal_dt, steps, Vbias, W, L):
    # simulate와 같은 계산을 하면서 포화·차단·선형 중 어느 식을 썼는지 센다
    n = tau.shape[0]; v1 = np.zeros(n); vd = np.zeros(n); cnt = np.zeros(3)
    R = 500.; Rg = 2.7e4; a = R / (2 * Rg)
    for t in range(symbols.shape[0]):
        vg = gate_scale * symbols[t]
        for _ in range(steps):
            for i in range(n):
                b = kp[i] * W * R / L; Vp = vp[i]
                v1[i] += internal_dt * (vg - v1[i]) / tau[i]
                base = Vbias + a * (vg - v1[i])
                x = v1[i] - Vp
                delta = 2 * b * base + (b * x - 1) ** 2
                if delta < 0: delta = 0.
                if x >= 0:                                             # 차단
                    vd[i] = base; cnt[1] += 1
                elif base + (b / 2) * x * x <= x:                      # 포화
                    vd[i] = base + (b / 2) * x * x; cnt[0] += 1
                else:                                                  # 선형
                    vd[i] = -1 / b + x + (1 / b) * np.sqrt(delta); cnt[2] += 1
    return cnt


# 입력 신호 (모든 실험이 같은 신호)
BIN = np.random.default_rng(7).integers(0, 2, 1800).astype(float)
NARMA_U = np.random.default_rng(1234).uniform(0, 0.5, 2000)
NARMA_Y = np.zeros(2000)
for t in range(10, 1999):
    NARMA_Y[t + 1] = (0.3 * NARMA_Y[t] + 0.05 * NARMA_Y[t] * NARMA_Y[t - 9:t + 1].sum()
                      + 1.5 * NARMA_U[t - 9] * NARMA_U[t] + 0.1)


def run_oect(symbols, tau, kp=None, vp=None, gate_scale=0.2):
    kp = np.full(len(tau), KP0) if kp is None else np.asarray(kp, float)
    vp = np.full(len(tau), VP0) if vp is None else np.asarray(vp, float)
    return simulate(symbols, np.asarray(tau, float), kp, vp, gate_scale, INTERNAL_DT, STEPS, VBIAS, W_CH, L_CH)


def rest_output(kp, vp):
    # 게이트 입력이 0으로 오래 유지됐을 때의 출력 (V1 = VG = 0)
    return float(simulate(np.zeros(1), np.array([1e-9]), np.array([kp], float), np.array([vp], float),
                          0.0, INTERNAL_DT, 1, VBIAS, W_CH, L_CH)[0, 0])


def fine_run(sym, tau, kp, vp, gate_scale):
    # 0.2 ms마다 출력 (그림용)
    x = np.repeat(np.asarray(sym, float), STEPS)
    return simulate(x, np.asarray(tau, float), np.asarray(kp, float), np.asarray(vp, float),
                    gate_scale, INTERNAL_DT, 1, VBIAS, W_CH, L_CH)


# ════════ 4단계. 측정 노이즈 추가 ════════
REF_SD_BIN = run_oect(BIN, np.array([TAU0]), gate_scale=0.2)[100:].std()
REF_SD_NARMA = run_oect(NARMA_U, np.array([TAU0]), gate_scale=0.4)[200:].std()


def add_noise(clean, level, ref_sd, key):
    if level == 0:
        return clean
    rng = np.random.default_rng(key)
    return clean + rng.normal(size=clean.shape) * level * ref_sd


# ════════ 5단계. 성능 채점 ════════
ALPHAS = np.logspace(-6, 4, 11)
WASH, MAXD = 100, 20


def r2(y, p):
    return 1 - np.sum((y - p) ** 2) / np.sum((y - y.mean()) ** 2)


def ridge_fit_predict(Xtr, Ytr, Xev, alpha):
    m = Xtr.mean(0); s = Xtr.std(0); s = np.where(s < 1e-12, 1, s)
    A = np.column_stack([np.ones(len(Xtr)), (Xtr - m) / s])
    E = np.column_stack([np.ones(len(Xev)), (Xev - m) / s])
    M = A.T @ A
    M[1:, 1:] += alpha * np.eye(Xtr.shape[1])
    return E @ np.linalg.solve(M, A.T @ Ytr)


def split3(n):
    a1 = int(0.5 * n); a2 = a1 + int(0.2 * n)
    return a1, a2


def capacity(X, Y, per_target=False):
    # 검증 구간에서 α를 고르고, 시험 구간 R²(음수는 0)의 합. per_target=True면 정답별 R²도 돌려준다
    a1, a2 = split3(len(X))
    val = [np.mean([r2(Y[a1:a2, j], p[:, j]) for j in range(Y.shape[1])])
           for p in (ridge_fit_predict(X[:a1], Y[:a1], X[a1:a2], a) for a in ALPHAS)]
    k = int(np.argmax(val)); best = ALPHAS[k]
    p = ridge_fit_predict(X[:a2], Y[:a2], X[a2:], best)
    per = [max(0.0, r2(Y[a2:, j], p[:, j])) for j in range(Y.shape[1])]
    out = (sum(per), best, int(k in (0, len(ALPHAS) - 1)))
    return out + (per,) if per_target else out


def score_mc(states, per_target=False):
    idx = np.arange(WASH + MAXD, len(states))
    Y = np.column_stack([BIN[idx - d] for d in range(1, MAXD + 1)])
    return capacity(states[idx], Y, per_target)


def score_narma(states, return_pred=False):
    X = states[200:]; Y = NARMA_Y[200:, None]
    a1, a2 = split3(len(X))
    val = [np.sqrt(np.mean((Y[a1:a2, 0] - ridge_fit_predict(X[:a1], Y[:a1], X[a1:a2], a)[:, 0]) ** 2))
           for a in ALPHAS]
    best = ALPHAS[int(np.argmin(val))]
    p = ridge_fit_predict(X[:a2], Y[:a2], X[a2:], best)[:, 0]
    nrmse = float(np.sqrt(np.mean((Y[a2:, 0] - p) ** 2)) / Y[a2:, 0].std())
    return (nrmse, p, Y[a2:, 0]) if return_pred else nrmse


_Z = 4 * NARMA_U - 1
NL2_Y = np.column_stack([1.5 * np.roll(_Z, d) ** 2 - 0.5 for d in (1, 2, 3)] +
                        [np.roll(_Z, i) * np.roll(_Z, j) for i, j in ((1, 2), (1, 3), (2, 3))])


def score_nl2(states):
    return capacity(states[200:], NL2_Y[200:])[0]


# ════════ 6단계. 공정한 비교 ════════
def matched_ideal(tau):
    return np.exp(np.linspace(np.log(tau.min()), np.log(tau.max()), N))


def gap_stats(tau):
    lt = np.sort(np.log(tau)); g = np.diff(lt); i = int(np.argmax(g))
    return dict(real_span=float(np.exp(lt[-1] - lt[0])), max_gap_ratio=float(np.exp(g.max())),
                gap_lo=float(np.exp(lt[i])), gap_hi=float(np.exp(lt[i + 1])))


# ════════ 웹 서버용: 조건 하나를 여러 시드로 계산 ════════
def _population(span, G, layout, cv, variant, seed):
    # 노트북 run_condition과 같은 난수 키로 실제 집단을 만든다
    lid = 0 if layout == 'log' else seed % N_LAYOUT
    tau_design, labels, centers = design_tau(span, G, layout, lid)
    key = [seed, span, G, LAYOUTS.index(layout), int(round(cv * 1e4)), ALL_VARIANTS.index(variant)]
    tau = apply_d2d(tau_design, cv, np.random.default_rng(key + [11]))
    kp, vp = device_params(variant, np.random.default_rng(key + [23]))
    return dict(tau=tau, labels=labels, centers=centers, kp=kp, vp=vp, key=key, layout_id=lid)


def run_seed(span, G, layout, cv, noise, variant, seed, mc_only=False, real_only=False, keep=False):
    pop = _population(span, G, layout, cv, variant, seed)
    nk = pop['key'] + [int(round(noise * 1e4))]                 # 노이즈 난수 키 (두 집단이 같은 노이즈)
    groups = [('real', pop['tau'])]
    if not real_only:
        groups.append(('ideal', matched_ideal(pop['tau'])))
    res = dict(pop=pop, gap=gap_stats(pop['tau']))
    for kind, t in groups:
        kpg = coupled_kp(variant, t, pop['kp'])
        sb = run_oect(BIN, t, kpg, pop['vp'], 0.2)
        nb = add_noise(sb, noise, REF_SD_BIN, nk + [1])
        mc, alpha, bnd, per = score_mc(nb, per_target=True)
        g = dict(tau=t, kp=kpg, mc=mc, mc_per=per, alpha=alpha, boundary=bnd)
        if not mc_only:
            sn = run_oect(NARMA_U, t, kpg, pop['vp'], 0.4)
            xn = add_noise(sn, noise, REF_SD_NARMA, nk + [2])
            g['narma'], g['narma_pred'], g['narma_true'] = score_narma(xn, return_pred=True)
            g['nl2'] = score_nl2(xn)
        if keep and kind == 'real':
            res['sb'], res['nb'] = sb, nb
        res[kind] = g
    return res


def _ci95(x):
    from scipy import stats
    x = np.asarray(x, float)
    return float('nan') if len(x) < 2 else float(stats.t.ppf(0.975, len(x) - 1) * x.std(ddof=1) / np.sqrt(len(x)))


def _verdict(ratios, deltas):
    m, c = float(np.mean(ratios)), _ci95(ratios)
    if np.isnan(c):
        return 'single', '반복 1회 (판정은 2회 이상)'
    lo, hi = m - c, m + c
    if hi < 1 - EQ_MARGIN:
        return 'ideal', '이상적이 우세'
    if lo >= 1 - EQ_MARGIN and hi <= 1 + EQ_MARGIN:
        return 'equal', '동등 (±2%)'
    if np.mean(deltas) - _ci95(deltas) > 0:
        return 'real', '실제 집단이 우세'
    return 'unsure', '불확실 / 작은 손해'


def _nan_to_none(x):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else x


def run_summary(cfg):
    """1–6단계: 조건 하나를 시드 여러 개로 계산해 요약한다 (그림용 데이터 포함)."""
    span, G, layout, cv, noise = cfg['span'], cfg['G'], cfg['layout'], cfg['cv'], cfg['noise']
    variant, seeds = cfg['variant'], [cfg['seed_offset'] + s for s in range(cfg['seeds'])]
    per = [run_seed(span, G, layout, cv, noise, variant, s, keep=(i == 0)) for i, s in enumerate(seeds)]
    p0 = per[0]
    ratios = [r['real']['mc'] / r['ideal']['mc'] for r in per]
    deltas = [r['real']['mc'] - r['ideal']['mc'] for r in per]
    vkey, vtext = _verdict(ratios, deltas)
    agg = lambda k: dict(real=float(np.mean([r['real'][k] for r in per])), ideal=float(np.mean([r['ideal'][k] for r in per])),
                         real_ci=_nan_to_none(_ci95([r['real'][k] for r in per])), ideal_ci=_nan_to_none(_ci95([r['ideal'][k] for r in per])))
    # 동작 영역 (시드 1회차, 실제 집단, MC 입력)
    reg = regime_counts(BIN, np.asarray(p0['pop']['tau'], float), np.asarray(p0['real']['kp'], float),
                        np.asarray(p0['pop']['vp'], float), 0.2, INTERNAL_DT, STEPS, VBIAS, W_CH, L_CH)
    # 그림 2 형식: 가장 빠른·가운데·가장 느린 소자의 0.2 ms 응답 (MC 입력, 1,500–1,700 ms)
    tau0 = p0['pop']['tau']; order = np.argsort(tau0); pick = [order[0], order[N // 2], order[-1]]
    W0, W1 = 300, 340
    kpP, vpP = p0['real']['kp'][pick], p0['pop']['vp'][pick]
    fine = fine_run(BIN[:W1], tau0[pick], kpP, vpP, 0.2)
    traces = []
    for k, i in enumerate(pick):
        base = rest_output(kpP[k], vpP[k])                                   # 입력 0일 때 출력 (바닥)
        tf = np.arange(W0 * STEPS, W1 * STEPS)
        traces.append(dict(tau_ms=float(tau0[i] * 1e3),
                           line=[[float((t + 1) * 0.2), float((fine[t, k] - base) * 1e3)] for t in tf],
                           rec=[[float((t + 1) * 5), float((p0['sb'][t, i] - base) * 1e3)] for t in range(W0, W1)],
                           noisy=[[float((t + 1) * 5), float((p0['nb'][t, i] - base) * 1e3)] for t in range(W0, W1)]))
    vg = [[float(t * 5 + d), float(0.2 * BIN[t])] for t in range(W0, W1) for d in (0, 5)]
    G_ = G
    return dict(
        config=cfg, seeds=seeds,
        mc=agg('mc'), narma=agg('narma'), nl2=agg('nl2'),
        ratio=float(np.mean(ratios)), ratio_ci=_nan_to_none(_ci95(ratios)), ratios=ratios,
        verdict=dict(key=vkey, text=vtext),
        mc_per=dict(real=np.mean([r['real']['mc_per'] for r in per], 0).tolist(),
                    ideal=np.mean([r['ideal']['mc_per'] for r in per], 0).tolist()),
        alpha_boundary=float(np.mean([r['real']['boundary'] for r in per])),
        max_gap=float(np.mean([r['gap']['max_gap_ratio'] for r in per])),
        real_span=float(np.mean([r['gap']['real_span'] for r in per])),
        r=_nan_to_none(cv_to_sigma(cv) / (np.log(span) / (G_ - 1)) if G_ > 1 else float('nan')),
        regime=dict(saturation=int(reg[0]), cutoff=int(reg[1]), linear=int(reg[2])),
        noise_sd_mv=float(noise * REF_SD_BIN * 1e3),
        vis=dict(tau=tau0.tolist(), centers=p0['pop']['centers'].tolist(), gap=p0['gap'],
                 ideal_tau=p0['ideal']['tau'].tolist(), ideal_gap=gap_stats(p0['ideal']['tau']),
                 layout_id=p0['pop']['layout_id'], traces=traces, vg=vg,
                 narma_pred=p0['real']['narma_pred'][:150].tolist(), narma_true=p0['real']['narma_true'][:150].tolist()))


def g95_sweep(cfg):
    """7단계: 레시피 수 G = 1, 3, 5, 10과 이상적 설계(G = 30, 편차 0%)를 비교해 G95를 찾는다."""
    span, layout, cv, noise, variant = cfg['span'], cfg['layout'], cfg['cv'], cfg['noise'], cfg['variant']
    seeds = [cfg['seed_offset'] + s for s in range(cfg['seeds'])]
    ideal = [run_seed(span, N, 'log', 0.0, noise, variant, s, mc_only=True, real_only=True)['real']['mc'] for s in seeds]
    ref = float(np.mean(ideal))
    rows = []
    for G in [1, 3, 5, 10]:
        rs = [run_seed(span, G, layout, cv, noise, variant, s, mc_only=True, real_only=(G == 1)) for s in seeds]
        mc = [r['real']['mc'] for r in rs]
        rows.append(dict(G=G, mc=float(np.mean(mc)), mc_ci=_nan_to_none(_ci95(mc)),
                         matched=float(np.mean([r['ideal']['mc'] for r in rs])) if G > 1 else None,
                         ratio=float(np.mean([r['real']['mc'] / r['ideal']['mc'] for r in rs])) if G > 1 else None))
    nominal = next((r['G'] for r in rows if r['mc'] >= 0.95 * ref), None)          # 설계 범위 대비
    matched = next((r['G'] for r in rows if r['G'] > 1 and r['ratio'] >= 0.95), None)   # 실제 범위 대비
    return dict(config=cfg, ref=ref, ref_ci=_nan_to_none(_ci95(ideal)), rows=rows, nominal=nominal, matched=matched)
