"""τ 측정: 모의 장비의 측정 파형 생성과 완화 구간 τ 적합 (웹 버전 service/src/core/의 rng.ts, generate.ts, fit.ts와 같은 계산).

모의 장비는 게이트에 사각 펄스를 주고 출력 감소량(mV)을 기록한다. 소자 모델은 연구와 같은 공핍형 OECT 식이다
(Landry et al. 2024, V_p = +0.6 V, 겹치지 않는 영역 판정). 난수 생성기도 웹 버전과 비트 단위로 같아서
같은 키(시드·어레이·소자·반복 번호)면 같은 파형이 나온다.
"""
import math

import numpy as np

M32 = 0xFFFFFFFF


# ════════ 재현 가능한 난수 (웹 버전 core/rng.ts) ════════
def _imul(a, b):
    return ((a & M32) * (b & M32)) & M32


def _cyrb128(s):
    """문자열 → 128비트 상태. JavaScript의 32비트 정수 연산을 그대로 따른다."""
    h1, h2, h3, h4 = 1779033703, 3144134277, 1013904242, 2773480762
    units = s.encode('utf-16-le')
    for i in range(0, len(units), 2):
        k = units[i] | (units[i + 1] << 8)                    # charCodeAt: UTF-16 코드 단위
        h1 = h2 ^ _imul(h1 ^ k, 597399067)
        h2 = h3 ^ _imul(h2 ^ k, 2869860233)
        h3 = h4 ^ _imul(h3 ^ k, 951274213)
        h4 = h1 ^ _imul(h4 ^ k, 2716044179)
    h1 = _imul(h3 ^ (h1 >> 18), 597399067)
    h2 = _imul(h4 ^ (h2 >> 22), 2869860233)
    h3 = _imul(h1 ^ (h3 >> 17), 951274213)
    h4 = _imul(h2 ^ (h4 >> 19), 2716044179)
    h1 ^= h2 ^ h3 ^ h4
    h2 ^= h1
    h3 ^= h1
    h4 ^= h1
    return h1 & M32, h2 & M32, h3 & M32, h4 & M32


def _jsstr(x):
    """JavaScript String(x)와 같은 문자열 (정수인 실수는 소수점 없이)."""
    if isinstance(x, bool):
        return 'true' if x else 'false'
    if isinstance(x, float) and x.is_integer():
        return str(int(x))
    return str(x)


class Rng:
    """sfc32 균등 난수 + Box–Muller 정규 난수. 난수열은 키에서만 정해진다."""

    def __init__(self, key):
        self.a, self.b, self.c, self.d = _cyrb128('\u001f'.join(_jsstr(k) for k in key))
        self.spare = None
        for _ in range(12):                                     # 초기 상태 섞기
            self.next()

    def next(self):
        t = (self.a + self.b) & M32
        self.a = self.b ^ (self.b >> 9)
        self.b = (self.c + (self.c << 3)) & M32
        self.c = ((self.c << 21) | (self.c >> 11)) & M32
        self.d = (self.d + 1) & M32
        t = (t + self.d) & M32
        self.c = (self.c + t) & M32
        return t / 4294967296

    def normal(self):
        if self.spare is not None:
            s, self.spare = self.spare, None
            return s
        u = 0.0
        while u == 0:
            u = self.next()
        v = self.next()
        r = math.sqrt(-2 * math.log(u))
        self.spare = r * math.sin(2 * math.pi * v)
        return r * math.cos(2 * math.pi * v)


def cv_to_sigma(cv):
    return math.sqrt(math.log1p(cv * cv))


def lognormal_multiplier(rng, cv):
    if cv <= 0:
        return 1.0
    s = cv_to_sigma(cv)
    return math.exp(-0.5 * s * s + s * rng.normal())


# ════════ 측정 파형 생성 (웹 버전 core/generate.ts) ════════
KP0, VP0 = 0.582e-3, 0.6                # 연구 엔진의 기준값 (Landry Table III, 공핍형 Vp)
DEFAULT_AMP_V = 0.2                     # 기본 펄스 크기 = 연구의 MC 입력 크기
VBIAS, W_CH, L_CH, R_OUT, RG = -0.5, 101e-6, 200e-6, 500, 2.7e4
FEED, MAX_INNER_DT = R_OUT / (2 * RG), 2e-4


def amp_of(p):
    return p.get('ampV') if p.get('ampV') is not None else DEFAULT_AMP_V


def true_tau_s(experiment_seed, array_id, device_id, demo_tau_s, demo_cv):
    """소자의 실제(모의 제작) τ. 제작 단계에서 한 번 정해진다."""
    rng = Rng(['fab', experiment_seed, array_id, device_id])
    return demo_tau_s * lognormal_multiplier(rng, demo_cv)


def trace_length(p):
    return int(math.floor((p['preS'] + p['widthS'] + p['relaxS']) / p['dtS'] + 0.5)) + 1


def pulse_off_s(p):
    return p['preS'] + p['widthS']


def output_of(v1, vg, kp, vp, vd=VBIAS):
    """공핍형 OECT 한 개의 출력 전압 (연구 엔진 simulate()와 같은 식)."""
    b = kp * W_CH * R_OUT / L_CH
    base = vd + FEED * (vg - v1)
    x = v1 - vp
    if x >= 0:                                                  # 차단
        return base
    sat = base + (b / 2) * x * x
    if sat <= x:                                                # 포화
        return sat
    u = b * x - 1
    delta = 2 * b * base + u * u
    if delta < 0:
        delta = 0
    return -1 / b + x + math.sqrt(delta) / b                    # 선형


def clean_response(tau_s, p, kp=KP0, vp=VP0):
    """펄스 하나에 대한 출력 감소량 (mV, 노이즈 없음)."""
    n, amp = trace_length(p), amp_of(p)
    t_on, t_off = p['preS'], pulse_off_s(p)
    k = max(1, math.ceil(p['dtS'] / MAX_INNER_DT))
    h = p['dtS'] / k
    vd = p.get('vdV') if p.get('vdV') is not None else VBIAS
    rest = output_of(0, 0, kp, vp, vd)
    y = np.empty(n)
    v1 = 0.0
    for i in range(n):
        t = i * p['dtS']
        vg = amp if t_on <= t < t_off else 0
        if i > 0:
            for _ in range(k):
                v1 += h * (vg - v1) / tau_s
        y[i] = (rest - output_of(v1, vg, kp, vp, vd)) * 1e3
    return y


_ref_mv = 0.0


def ref_response_mv():
    """노이즈 기준: 기본 펄스(0.2 V)에서 다 차오른 출력 감소량. 노이즈 %는 이 값에 대한 비율이다."""
    global _ref_mv
    if not _ref_mv:
        y = clean_response(1e-4, {'shape': 'square', 'preS': 0, 'widthS': 0.05, 'relaxS': 0, 'dtS': 1e-4, 'ampV': DEFAULT_AMP_V})
        _ref_mv = abs(y[-2])
    return _ref_mv


def measured_response(tau_s, p, noise_pct, run_seed, array_id, device_id, repeat_index):
    """모의 장비가 기록한 파형 = 깨끗한 응답 + 측정 노이즈 (float32로 저장)."""
    clean = clean_response(tau_s, p)
    rng = Rng(['meas', run_seed, array_id, device_id, repeat_index])
    sd = noise_pct / 100 * ref_response_mv()
    return np.array([clean[i] + sd * rng.normal() for i in range(len(clean))], dtype=np.float32)


# ════════ 완화 구간 τ 적합 (웹 버전 core/fit.ts) ════════
# y(t) = baseline + amplitude · exp(−(t − t0)/τ). τ를 하나 정하면 baseline과 amplitude는 선형 최소제곱으로 바로 풀린다.
# 그래서 τ 하나만 로그 격자로 훑은 뒤 황금분할로 다듬는다(가변 투영).
FIT_VERSION = 'exp-relaxation-fit/1.1 (τ 로그 격자 + 황금분할 탐색, 기준선·진폭 선형 최소제곱, R²는 t0~t0+5τ 구간) · Python'
FIT_RULES = dict(minWindowOverTau=3, warnWindowOverTau=5, minTauOverDt=3, minSnr=5, minR2=0.9,
                 qualityWindowOverTau=5, minPoints=8)


def _lin_solve(t, y, tau):
    e = np.exp(-t / tau)
    n = len(t)
    se, see, sy, sey = e.sum(), (e * e).sum(), y.sum(), (e * y).sum()
    det = n * see - se * se
    if not abs(det) > 1e-300:
        return None
    a = (n * sey - se * sy) / det
    b = (sy - a * se) / n
    r = y - b - a * e
    return a, b, float((r * r).sum())


def fit_relaxation(y, dt_s, t0_s, method=FIT_VERSION):
    y = np.asarray(y, float)
    i0 = math.ceil(t0_s / dt_s - 1e-9)
    n = len(y) - i0
    base = dict(valid=False, warning=None, failReason=None, estimatedTauS=None, baseline=None, amplitude=None,
                t0S=t0_s, windowStartS=i0 * dt_s, windowEndS=(len(y) - 1) * dt_s, r2=None, rmse=None, snr=None, method=method)
    if n < FIT_RULES['minPoints']:
        return {**base, 'failReason': '완화 구간 데이터가 너무 적음'}
    t = (i0 + np.arange(n)) * dt_s - t0_s
    v = y[i0:]
    T = t[-1]
    lo, hi, G = math.log(dt_s / 2), math.log(T * 20), 90
    best, best_sse, grid = -1, math.inf, []
    for k in range(G):
        lt = lo + (hi - lo) * k / (G - 1)
        grid.append(lt)
        s = _lin_solve(t, v, math.exp(lt))
        if s and s[2] < best_sse:
            best_sse, best = s[2], k
    if best < 0:
        return {**base, 'failReason': '적합 계산 실패 (수치 오류)'}
    if best in (0, G - 1):
        return {**base, 'failReason': 'τ가 탐색 범위 경계에 걸림 (지수 완화가 보이지 않음)'}
    a, b = grid[best - 1], grid[best + 1]
    gr = (math.sqrt(5) - 1) / 2

    def f(lt):
        s = _lin_solve(t, v, math.exp(lt))
        return s[2] if s else math.inf

    c, d = b - gr * (b - a), a + gr * (b - a)
    fc, fd = f(c), f(d)
    for _ in range(80):
        if fc < fd:
            b, d, fd = d, c, fc
            c = b - gr * (b - a)
            fc = f(c)
        else:
            a, c, fc = c, d, fd
            d = a + gr * (b - a)
            fd = f(d)
    tau = math.exp((a + b) / 2)
    amp, bl, sse = _lin_solve(t, v, tau)
    # 품질 지표(R²)는 정보가 있는 감쇠 구간 [t0, t0 + 5τ]에서 계산한다
    nq = max(FIT_RULES['minPoints'], min(n, math.ceil(FIT_RULES['qualityWindowOverTau'] * tau / dt_s) + 1))
    vq = v[:nq]
    resid = vq - bl - amp * np.exp(-t[:nq] / tau)
    sst = float(((vq - vq.mean()) ** 2).sum())
    r2 = 1 - float((resid ** 2).sum()) / sst if sst > 0 else None
    rmse = math.sqrt(sse / n)                                   # 잔차 표준편차는 전체 완화 구간에서 (잡음 추정)
    snr = abs(amp) / rmse if rmse > 0 else math.inf
    out = {**base, 'estimatedTauS': tau, 'baseline': float(bl), 'amplitude': float(amp), 'r2': r2, 'rmse': rmse,
           'snr': snr if math.isfinite(snr) else None}
    # 실패 판정 (실패값을 정상 τ로 바꾸지 않고 사유와 함께 남긴다)
    if amp <= 0:
        return {**out, 'failReason': '완화 진폭이 0 이하 (감쇠가 보이지 않음)'}
    if snr < FIT_RULES['minSnr']:
        return {**out, 'failReason': f"신호 대 잡음비 부족 (SNR {snr:.1f} < {FIT_RULES['minSnr']})"}
    if r2 is None or r2 < FIT_RULES['minR2']:
        return {**out, 'failReason': f"적합 품질 낮음 (R² {r2:.3f} < {FIT_RULES['minR2']})" if r2 is not None else '적합 품질 낮음'}
    if T < FIT_RULES['minWindowOverTau'] * tau:
        return {**out, 'failReason': f'관측 시간이 너무 짧음 (완화 구간 {T * 1e3:.0f} ms < 3τ)'}
    if tau < FIT_RULES['minTauOverDt'] * dt_s:
        return {**out, 'failReason': f"기록 간격에 비해 τ가 너무 짧음 (τ < 3 × {dt_s * 1e3:.2f} ms)"}
    warning = f'완화 구간이 5τ보다 짧음 ({T / tau:.1f}τ)' if T < FIT_RULES['warnWindowOverTau'] * tau else None
    return {**out, 'valid': True, 'warning': warning}
