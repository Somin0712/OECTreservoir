"""Python 버전이 웹 버전(JavaScript)과 같은 숫자를 내는지 확인한다.  실행: pytest -q  (service-python 폴더에서)

reference_js.json은 웹 버전의 계산 함수로 만든 기준값이다 (service/scripts/python-reference.ts).
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import lab_bench  # noqa: E402
import lab_measure  # noqa: E402
import lab_rc  # noqa: E402
from main import app  # noqa: E402

REF = json.loads((Path(__file__).parent / 'reference_js.json').read_text(encoding='utf-8'))
REL = 1e-9


def close(a, b, rel=REL, path=''):
    """중첩된 dict/list의 숫자가 상대 오차 rel 안에서 같은지 (None은 None과만 같다)."""
    if isinstance(b, dict):
        for k in b:
            close(a[k], b[k], rel, f'{path}.{k}')
    elif isinstance(b, list):
        assert len(a) == len(b), path
        for i, (x, y) in enumerate(zip(a, b)):
            close(x, y, rel, f'{path}[{i}]')
    elif isinstance(b, (int, float)) and not isinstance(b, bool):
        # 신뢰구간 폭(ci)은 거의 같은 값들의 표준편차라 마지막 자리 차이가 커진다 → 1e-6으로 비교
        assert a == pytest.approx(b, rel=1e-6 if path.endswith('.ci') else rel, abs=1e-12), path
    else:
        assert a == b, path


def test_measurement_waveform_and_fit():
    for c in REF['synth']:
        i = c['input']
        y = lab_measure.measured_response(i['trueTauS'], i['pulse'], i['noisePct'], i['runSeed'], i['arrayId'], i['deviceId'], i['repeatIndex'])
        np.testing.assert_allclose(y, np.asarray(c['y'], np.float32), rtol=1e-6, atol=1e-6)   # 같은 난수 → 같은 파형 (float32)
        f = lab_measure.fit_relaxation(y, i['pulse']['dtS'], lab_measure.pulse_off_s(i['pulse']))
        assert f['valid'] == c['fit']['valid']
        assert f['estimatedTauS'] == pytest.approx(c['fit']['estimatedTauS'], rel=1e-7)
        assert f['r2'] == pytest.approx(c['fit']['r2'], rel=1e-7)


def test_fabricated_tau():
    for c in REF['fab']:
        s, a, d, t, cv = c['input']
        assert lab_measure.true_tau_s(s, a, d, t, cv) == pytest.approx(c['tau'], rel=1e-12)


def test_rc_measured():
    i = REF['measured']['input']
    close(lab_rc.evaluate_measured(i['tauS'], i['noisePct'], i['seeds'], i['salt']), REF['measured']['out'])


def test_rc_design_and_sweep():
    i = REF['design']['input']
    close(lab_rc.evaluate_design(i['design'], i['noisePct'], i['seeds']), REF['design']['out'])
    out = lab_rc.sweep(REF['sweep']['input'])
    out['createdAt'] = 0
    exp = dict(REF['sweep']['out'])
    exp.pop('version')
    out.pop('version')
    close(out, exp)


def test_rc_addition():
    i = REF['addition']['input']
    close(lab_rc.evaluate_addition(i['tauS'], i['options'], i['cv'], i['noisePct'], i['seeds'], i['salt']), REF['addition']['out'])


def test_bench():
    i = REF['bench']['input']
    r = lab_bench.run_bench(i['trueTauS'], i['measuredTauS'], i['noisePct'], i['key'])
    close(r['measured'], REF['bench']['measured'])
    close(r['predicted'], REF['bench']['predicted'])
    col = r['columns'][0]
    assert [v is None for v in col] == [v is None for v in REF['bench']['col0']]
    close([v for v in col if v is not None], [v for v in REF['bench']['col0'] if v is not None])


def test_api():
    c = TestClient(app)
    assert c.get('/api/health').json()['ok']
    assert c.post('/api/rc/measured', json={'tauS': [0.01], 'noisePct': 1, 'seeds': 1, 'salt': 0}).status_code == 422
    i = REF['synth'][0]['input']
    r = c.post('/api/measure/synthesize', json=i).json()
    f = c.post('/api/measure/fit', json={'y': r['y'], 'dtS': r['dtS'], 't0S': r['t0S']}).json()
    assert f['estimatedTauS'] == pytest.approx(REF['synth'][0]['fit']['estimatedTauS'], rel=1e-7)
    assert math.isclose(r['t0S'], i['pulse']['preS'] + i['pulse']['widthS'])
