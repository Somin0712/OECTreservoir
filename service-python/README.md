# OECT Array Lab — Python 버전

웹 버전([`../service`](../service))과 **화면은 같고, 계산은 Python 서버**가 하는 버전입니다.
계산 엔진은 연구 노트북과 같은 `oect_engine.py`(공핍형 OECT 모델, Numba)를 그대로 씁니다.

| 계산 | 파일 | 쓰는 곳 |
|---|---|---|
| 모의 장비 측정 파형 생성 (게이트 사각 펄스 · 드레인 V_D) | `lab_measure.py` | ② τ 측정 |
| 완화 구간 τ 적합 (로그 격자 + 황금분할, 기준선·진폭 선형 최소제곱) | `lab_measure.py` | ② τ 측정 |
| MC·NARMA10 성능 시뮬레이션, 설계 탐색, 레시피 추가 효과 | `lab_rc.py` → `oect_engine.py` | ③ 추가 판단 · ④ 새 레시피 계획 · 가상 설계 계산기 |
| 시험 신호 응답 기록과 채점 | `lab_bench.py` → `oect_engine.py` | ⑤ 실제 성능 확인 |
| API 서버 (FastAPI) | `main.py` | 화면 ↔ 계산 |

화면 그리기, 실험 저장(브라우저 IndexedDB), 측정 진행 시간 처리, 설계 상의(AI)는 웹 버전과 같이 브라우저에서 합니다.
처음 열면 보이는 샘플 실험(측정이 끝난 상태)도 브라우저가 만든 데이터입니다. 새로 하는 측정과 계산은 모두 이 서버를 거칩니다.

## 실행
```bash
cd service-python
pip install -r requirements.txt
python main.py            # → 브라우저에서 http://127.0.0.1:8000 이 열린다
```
- 처음 실행하면 Numba가 계산 함수를 컴파일하느라 수십 초 걸립니다. 그다음부터는 바로 뜹니다.
- 화면 오른쪽 위에 **"계산: Python 서버"** 표시가 있으면 Python 버전입니다.
- 웹 버전과 저장소가 따로라서(주소가 다름), 웹 버전에서 만든 실험은 여기 나오지 않습니다.

## 웹 버전과 같은 숫자인가
같습니다. 난수 생성기(측정 노이즈용 sfc32, 성능 계산용 numpy PCG64)와 난수 키, 계산 순서를 웹 버전과 맞춰서
같은 입력이면 같은 파형·같은 τ·같은 MC/NARMA10이 나옵니다.

```bash
pytest -q                 # tests/reference_js.json(웹 버전 계산 결과)과 비교
```
비교 항목: 측정 파형(float32), τ 적합값과 R², 소자 제작 τ, 측정 τ 성능, 가상 설계·설계 탐색, 레시피 추가 효과, ⑤ 실제 성능(기록과 채점).
상대 오차 10⁻⁹ 이내로 맞고, 신뢰구간 폭만 10⁻⁶ 이내입니다(거의 같은 값들의 표준편차라 마지막 자리 차이가 커짐).

기준값을 다시 만들려면 `service` 폴더에서:
```bash
npx vite-node scripts/python-reference.ts > ../service-python/tests/reference_js.json
```

## API
| 경로 | 하는 일 |
|---|---|
| `GET /api/health` | 엔진 버전 |
| `POST /api/measure/synthesize` | 소자 하나의 측정 파형 (실제 τ, 펄스 조건, 노이즈, 난수 키) |
| `POST /api/measure/fit` | 파형 → τ 적합 결과 (실패 사유 포함) |
| `POST /api/rc/measured` | 측정한 τ 집단의 MC·NARMA10 (같은 범위 이상 집단과 비교) |
| `POST /api/rc/design` | 가상 설계(레시피 수 G, 편차, τ 범위)의 성능 |
| `POST /api/rc/sweep` | 편차·레시피 수를 한 축씩 바꾼 설계 탐색과 G95 |
| `POST /api/rc/addition` | 측정 τ에 새 레시피 소자를 더했을 때 MC·NARMA10 변화 |
| `POST /api/bench` | ⑤ 시험 신호 기록과 채점 (직접 잰 값 · τ로 계산한 예상) |

잘못된 값(소자 2개 미만, 음수 시간 등)은 계산 전에 422로 거절합니다. `http://127.0.0.1:8000/docs`에서 직접 호출해 볼 수 있습니다.

## 화면 다시 만들기
`static/index.html`은 웹 버전 소스를 "계산은 서버에 맡기는" 설정으로 빌드한 파일입니다. 화면을 고친 뒤에는 `service` 폴더에서:
```bash
npm install
npm run build:python      # → service-python/static/index.html
```
웹 버전(`npm run build:single`)에는 영향이 없습니다. 차이는 `service/src/backend/python.ts`의 `PYTHON` 값 하나로 갈립니다.
