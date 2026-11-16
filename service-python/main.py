"""OECT Array Lab — Python 버전 서버.

화면은 웹 버전과 같고(static/index.html), 계산은 이 서버가 한다:
  - τ 측정: 모의 장비 파형 생성, 완화 구간 τ 적합            (lab_measure.py)
  - 성능 시뮬레이션: MC·NARMA10, 설계 탐색, 레시피 추가 효과 (lab_rc.py → oect_engine.py)
  - ⑤ 실제 성능 확인: 시험 신호 응답과 채점                  (lab_bench.py → oect_engine.py)

실행:  python main.py   →  http://127.0.0.1:8000
"""
from pathlib import Path
from typing import List, Optional

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

import lab_bench
import lab_measure
import lab_rc

STATIC = Path(__file__).parent / 'static'
app = FastAPI(title='OECT Array Lab (Python)', version='0.5.0')


# ── 요청 형식 (잘못된 값은 계산 전에 422로 거절) ──
class Pulse(BaseModel):
    shape: str = 'square'
    preS: float = Field(ge=0)
    widthS: float = Field(gt=0)
    relaxS: float = Field(gt=0)
    dtS: float = Field(gt=0)
    ampV: Optional[float] = None
    vdV: Optional[float] = None
    repeats: Optional[int] = None


class SynthReq(BaseModel):
    trueTauS: float = Field(gt=0)
    pulse: Pulse
    noisePct: float = Field(ge=0)
    runSeed: int
    arrayId: str
    deviceId: str
    repeatIndex: int


class FitReq(BaseModel):
    y: List[float]
    dtS: float = Field(gt=0)
    t0S: float = Field(ge=0)


class MeasuredReq(BaseModel):
    tauS: List[float] = Field(min_length=2)
    noisePct: float = Field(ge=0)
    seeds: int = Field(ge=1, le=60)
    salt: int = Field(ge=0)


class Design(BaseModel):
    N: int = Field(ge=2)
    G: int = Field(ge=1)
    cv: float = Field(ge=0)
    loS: float = Field(gt=0)
    hiS: float = Field(gt=0)
    counts: Optional[List[int]] = None
    centersS: Optional[List[float]] = None


class DesignReq(BaseModel):
    design: Design
    noisePct: float = Field(ge=0)
    seeds: int = Field(ge=1, le=60)


class SweepReq(BaseModel):
    base: Design
    cvs: List[float]
    Gs: List[int]
    noisePct: float = Field(ge=0)
    seeds: int = Field(ge=1, le=60)
    sourceArrayId: Optional[str] = None
    sourceRunIndex: Optional[int] = None


class AddOption(BaseModel):
    targetS: float = Field(gt=0)
    k: int = Field(ge=1)


class AdditionReq(BaseModel):
    tauS: List[float] = Field(min_length=2)
    options: List[AddOption]
    cv: float = Field(ge=0)
    noisePct: float = Field(ge=0)
    seeds: int = Field(ge=1, le=60)
    salt: int = Field(ge=0)


class BenchReq(BaseModel):
    trueTauS: List[float] = Field(min_length=2)
    measuredTauS: List[float] = Field(min_length=2)
    noisePct: float = Field(ge=0)
    key: List[int]


def _plain(d):
    """pydantic 모델 → 계산 함수가 받는 dict (값이 없는 선택 항목은 뺀다)."""
    return d.model_dump(exclude_none=True)


# ── API ──
@app.get('/api/health')
def health():
    return {'ok': True, 'engine': lab_rc.RC_VERSION, 'fit': lab_measure.FIT_VERSION}


@app.post('/api/measure/synthesize')
def synthesize(r: SynthReq):
    p = _plain(r.pulse)
    y = lab_measure.measured_response(r.trueTauS, p, r.noisePct, r.runSeed, r.arrayId, r.deviceId, r.repeatIndex)
    return {'y': y.astype(float).tolist(), 'dtS': p['dtS'], 't0S': lab_measure.pulse_off_s(p)}


@app.post('/api/measure/fit')
def fit(r: FitReq):
    return lab_measure.fit_relaxation(np.asarray(r.y, float), r.dtS, r.t0S)


@app.post('/api/rc/measured')
def rc_measured(r: MeasuredReq):
    try:
        return lab_rc.evaluate_measured(r.tauS, r.noisePct, r.seeds, r.salt)
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post('/api/rc/design')
def rc_design(r: DesignReq):
    return lab_rc.evaluate_design(_plain(r.design), r.noisePct, r.seeds)


@app.post('/api/rc/sweep')
def rc_sweep(r: SweepReq):
    req = _plain(r)
    return lab_rc.sweep(req)


@app.post('/api/rc/addition')
def rc_addition(r: AdditionReq):
    try:
        return lab_rc.evaluate_addition(r.tauS, [o.model_dump() for o in r.options], r.cv, r.noisePct, r.seeds, r.salt)
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post('/api/bench')
def bench(r: BenchReq):
    if len(r.trueTauS) != len(r.measuredTauS):
        raise HTTPException(422, '실제 τ와 측정 τ의 소자 수가 다르다')
    return lab_bench.run_bench(r.trueTauS, r.measuredTauS, r.noisePct, r.key)


# ── 화면 ──
@app.get('/')
def index():
    page = STATIC / 'index.html'
    if not page.exists():
        raise HTTPException(500, 'static/index.html이 없다. service 폴더에서 npm run build:python을 먼저 실행한다.')
    return FileResponse(page)


if __name__ == '__main__':
    import webbrowser

    import uvicorn
    print('계산 엔진 준비 중 (처음 한 번은 Numba 컴파일로 수십 초 걸릴 수 있다)…')
    lab_rc.evaluate_measured([0.01, 0.03], 1.0, 1, 0)       # 첫 요청이 느리지 않게 미리 컴파일
    webbrowser.open('http://127.0.0.1:8000')
    uvicorn.run(app, host='127.0.0.1', port=8000)
