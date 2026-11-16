"""⑤ 실제 성능 확인 (웹 버전 service/src/bench/bench.ts와 같은 계산).

MC·NARMA10 입력 수열을 소자에 직접 넣고 출력을 기록해 성능을 잰다 (τ를 거치지 않는 실측 성능).
소자끼리 연결되지 않은 병렬 레저보어라, 같은 수열을 소자마다 차례로 넣고 기록을 합쳐 상태 행렬을 만든다.
모의 장비: 소자의 "실제" τ(모의 제작값)로 같은 모델을 돌린 응답에 출력 노이즈를 더한다. 실제 장비라면 여기가 계측 데이터다.
"""
import numpy as np

import oect_engine as E

SYMBOL_S = 0.005                                  # 입력 한 칸 5 ms
REST_STEPS = 200                                  # 두 시험 사이 쉬는 구간 (1초)


def outputs(tau_s, noise_pct, key):
    """τ 집단의 출력 (노이즈 포함). key가 같으면 같은 노이즈."""
    t, lvl = np.asarray(tau_s, float), noise_pct / 100
    return {'bin': E.add_noise(E.run_oect(E.BIN, t, gate_scale=0.2), lvl, E.REF_SD_BIN, list(key) + [1]),
            'narma': E.add_noise(E.run_oect(E.NARMA_U, t, gate_scale=0.4), lvl, E.REF_SD_NARMA, list(key) + [2])}


def score(o):
    """MC와 NARMA10은 따로 채점한다."""
    return {'mc': float(E.score_mc(o['bin'])[0]), 'narma': float(E.score_narma(o['narma']))}


def columns(o):
    """소자마다의 기록 (화면 표시용): ① MC 시험 → 쉬는 구간(None, 그래프에서 끊김) → ② NARMA10 시험."""
    rest = [None] * REST_STEPS
    return [o['bin'][:, k].tolist() + rest + o['narma'][:, k].tolist() for k in range(o['bin'].shape[1])]


def run_bench(true_tau_s, measured_tau_s, noise_pct, key):
    measured = outputs(true_tau_s, noise_pct, key)               # 모의 장비가 "기록"하는 출력
    predicted = score(outputs(measured_tau_s, noise_pct, key))   # 측정한 τ로 계산한 예측 (같은 노이즈 키)
    return {'columns': columns(measured), 'measured': score(measured), 'predicted': predicted}
