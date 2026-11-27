# OECT Reservoir

PEDOT:PSS OECT 소자를 병렬로 묶은 **물리 레저버(Reservoir Computing)** 를 설계하는 연구 코드와, 그 결과를 실험 흐름으로 옮긴 웹 서비스입니다.

[English README](README.md)

> **핵심 질문.** 공정 레시피(조건)를 적게 쓰고, 같은 레시피 안에서 자연스럽게 생기는 소자 편차로 τ(시간상수, 기억 시간) 범위를 채울 수 있을까?

| 폴더 | 내용 |
|---|---|
| [`simulation/`](simulation) | 전체 시뮬레이션과 분석 노트북 (실험 1–4, Figure 1–21). 영어판은 `simulation/`, 한국어 원본은 `simulation/korean/` |
| [`service/`](service) | **OECT Array Lab** 웹 버전: τ 측정 → 레시피 추가 판단 → 새 레시피 계획 → 실제 성능 확인. 계산까지 브라우저에서 (React + TypeScript), 설치 없이 HTML 파일 하나로 실행 |
| [`service-python/`](service-python) | **OECT Array Lab** Python 버전: 화면은 같고 계산은 Python 서버(FastAPI + 노트북과 같은 엔진)가 한다 |

---

## 1. 시뮬레이션 (`simulation/`)

`korean/OECT_full_simulation_depletion_v2.ipynb`(한국어 원본) 하나에 모든 실험과 분석이 들어 있습니다. 같은 내용을 영어로 옮긴 판은 `OECT_reservoir_simulation.ipynb`입니다. 실행 결과(그림·표)가 저장된 상태라 GitHub에서 바로 볼 수 있습니다.

### 모델
- Landry et al.(2024)의 단순화 OECT 모델: 게이트 쪽 이온 이완 `dV₁/dt = (V_G − V₁)/τ` + 포화·선형 출력식.
- PEDOT:PSS **공핍형**에 맞게 핀치오프 전압 `V_p = +0.6 V`, 동작 영역을 겹치지 않게 판정 (Bernards & Malliaras, 2007).
- 소자 30개에 같은 게이트 신호를 넣고, 출력에 측정 노이즈를 더한 뒤 ridge 회귀 출력층으로 채점합니다.
  - **MC** (기억 용량, 주 지표): 1–20칸 전 입력을 맞힌 R²의 합
  - **NARMA10** (보조 지표): 비선형 수열 예측 오차
  - **NL2**: 비선형성 진단

### 실험
| 실험 | 목적 |
|---|---|
| 1. 본실험 | 편차가 성능을 올리는지, 레시피 수를 얼마나 줄이는지(G95), 무엇이 그 효과를 설명하는지 |
| 2. 검증 | 실험 1에서 세운 **"최대 빈틈"** 가설을 새 시드·새 레시피 배치로 확인 (가설·기준은 실행 전에 고정) |
| 3. Kp·Vp 편차 | 이득 계수·핀치오프 전압도 소자마다 다를 때 결론이 유지되는지 |
| 4. τ–Kp 연관 | τ와 최대 출력이 함께 움직일 때(`Kp = Kp₀·(τ/τ₀)^β`) 결론이 유지되는지 |

### 주요 결과
- 편차는 같은 τ 범위를 고르게 채운 이상적 설계를 이기지 못합니다. 편차의 역할은 **τ 분포의 빈틈을 메우는 것**입니다.
- 그 덕분에 필요한 레시피 수를 **2–3배** 줄일 수 있습니다 (노이즈 1%, 편차 20%: G95 10 → 3, 범위 100배에서 10 → 5).
- 성능을 가장 잘 설명하는 지표는 **최대 빈틈**(정렬한 τ에서 이웃 두 값 비율의 최댓값)입니다. 새 데이터에서 Spearman ρ = −0.76 ~ −0.83이었고, 빈틈이 1.5배 이하이면 82%가 이상적 설계와 동등, 2배를 넘으면 0%였습니다.
- 측정 노이즈가 없으면 아주 작은 편차도 성능을 크게 올리는 것처럼 보입니다(착시). 그래서 노이즈를 반드시 넣고 비교했습니다.

**한계.** 단순화된 모델(거의 선형 영역에서 동작), 소자마다 독립인 백색 노이즈만 가정, 편차·노이즈 크기는 실측이 아닌 가정값입니다.

### 실행
```bash
cd simulation
pip install -r requirements.txt
jupyter notebook korean/OECT_full_simulation_depletion_v2.ipynb
```
1. 설정 셀에서 `MODE = 'QUICK'`으로 먼저 끝까지 돌려 코드가 도는지 확인합니다 (몇 분).
2. `MODE = 'FULL'`로 바꿔 다시 실행합니다 (2코어 기준 약 50분). 결과는 실험별 CSV로 조금씩 저장돼서, 끊겨도 이어서 계산합니다.

---

## 2. 웹 서비스: OECT Array Lab (`service/`)

시뮬레이션에서 얻은 기준(최대 빈틈)을 실제 실험 흐름에 쓰는 도구입니다. **레시피를 짜서 기판을 만들고 측정하는 사람**의 순서를 따릅니다.

| 단계 | 하는 일 |
|---|---|
| ① 기판 등록 | 공정 레시피(조건 메모)와 기판·소자 수를 등록합니다. τ는 입력하지 않고 측정으로만 얻습니다 |
| ② τ 측정 | 게이트에 사각 펄스(V_G, 시작 지연, 펄스 길이, 완화 기록 시간), 드레인에 일정한 V_D를 걸고, 펄스가 꺼진 뒤 출력이 돌아오는 구간으로 τ를 구합니다. 실시간 파형과 소자별 진행 상태가 보입니다 |
| ③ 추가 판단 | 어레이마다 최대 빈틈으로 판단합니다. 1.5배 이하 = 충분, 1.5–2배 = 추가는 선택, 2배 초과 = 추가 권장 |
| ④ 새 레시피 계획 | τ 지도에서 빈 구간이나 범위 바깥을 고르고, 채웠을 때 예상 MC 변화를 보고 공정 조건을 정합니다. 기판을 추가하면 ②에서 새 기판만 잽니다 |
| ⑤ 실제 성능 확인 (선택) | MC·NARMA10 시험 신호를 소자마다 실제로 넣어 성능을 직접 재고, τ로 계산한 예상값과 비교합니다 |

어느 단계에서나 **설계 상의** 창(AI 대화)에서 그 τ를 실제 공정으로 만들 수 있는지 의논할 수 있습니다. OpenAI API 키가 필요하고, 키는 열려 있는 브라우저 탭 안에만 보관됩니다.

> **데모 모드.** 실제 계측기와는 연결되어 있지 않습니다. 측정 파형은 모의 장비가 만든 합성 데이터이고, 성능은 측정한 τ를 넣은 시뮬레이션 값입니다.

### 실행
**바로 열기 (설치 없음).** [`service/oect-array-lab.html`](service/oect-array-lab.html)을 내려받아 크롬이나 엣지로 엽니다. 파일 하나에 앱 전체가 들어 있고, AI 대화를 빼면 인터넷 없이 동작합니다. 측정이 끝난 샘플 실험이 들어 있습니다.

**소스에서 실행 (Node.js 18 이상).**
```bash
cd service
npm install
npm run dev            # http://localhost:5173
npm test               # 단위 테스트 (vitest)
npm run build:single   # 파일 하나짜리 빌드 → dist-single/index.html
```
화면별 자세한 설명은 [`service/README.md`](service/README.md)에 있습니다.

### 웹 버전과 Python 버전
연구 시뮬레이션은 Python(노트북)으로 했습니다. 서비스는 두 가지로 제공합니다.

| | 웹 버전 (`service/`) | Python 버전 (`service-python/`) |
|---|---|---|
| 계산하는 곳 | 브라우저 (Python 엔진을 JavaScript로 한 줄씩 옮김) | Python 서버 (노트북과 같은 `oect_engine.py`) |
| 실행 | `oect-array-lab.html` 더블클릭 | `pip install -r requirements.txt` → `python main.py` |
| 좋은 점 | 설치·서버 없이 어디서나, 인터넷 없이도 시연 | 연구 코드를 그대로 쓰고, API로 다른 프로그램과 연결 가능 |

두 버전은 같은 입력에 같은 숫자를 냅니다(난수 생성기와 계산 순서를 맞춤). `service-python/tests`에서 웹 버전 결과와 비교합니다.

```bash
cd service-python
pip install -r requirements.txt
python main.py            # http://127.0.0.1:8000
pytest -q                 # 웹 버전과 같은 숫자인지 확인
```

---

## 참고 문헌
- Landry et al. (2024). 단순화 OECT 모델과 파라미터 (Table III).
- Bernards, D. A. & Malliaras, G. G. (2007). Steady-state and transient behavior of organic electrochemical transistors. *Advanced Functional Materials*, 17, 3538–3544.
