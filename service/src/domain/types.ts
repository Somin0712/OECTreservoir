// 데이터 모델. 시간은 내부적으로 모두 초(s) 단위로 저장하고, 화면에서만 ms로 바꿔 보여 준다.
//
// Experiment
//   ├─ recipes[]          (실험 단위로 공유: 같은 레시피 = 같은 공정 조건)
//   ├─ arrays[]
//   │    └─ devices[] → recipeId
//   └─ Run (별도 저장소)
//        ├─ snapshot      (실행 시작 시점의 레시피·어레이·측정 조건 복사본, 이후 바뀌지 않음)
//        └─ MeasurementJob[]  (arrayId, deviceId, repeatIndex, status, FitResult)
//              └─ RawTrace    (별도 저장소, jobId로 연결)

export type ID = string;

export interface Recipe {
  id: ID;                 // 예: R1
  name: string;
  processNote: string;    // 공정 조건 설명 (선택, 사용자가 직접 입력. 데모가 임의로 채우지 않음)
  processValue?: number | null;   // 주요 공정 변수의 값 (예: 어닐링 온도 120). 실험의 processAxis와 짝. 새 레시피 τ를 짐작하는 데 쓴다
  // ── 데모 전용: 모의 장비가 이 레시피 소자를 흉내 낼 때 쓰는 값. 실제 서비스에는 없다 (실제 τ는 측정으로만 얻는다) ──
  demoTauS: number;       // 모의 소자 τ 중심값 [s]
  demoCv: number;         // 모의 소자 간 편차 (변동계수, 0.1 = 10%)
}

// 기판: 레시피 하나로 만든 기판 한 장. 레시피가 다르면 기판이 다르다.
export interface Substrate {
  id: ID;                 // 예: A1 (어레이 A의 기판 1)
  recipeId: ID;
  memo: string;
  batch?: number;         // 제작 배치 번호 (1부터). 다음 배치에서 추가한 기판은 2, 3 …
}
export interface Device {
  id: ID;                 // 어레이 안에서 고유 (예: A1-03 = 기판 A1의 3번 소자)
  substrateId: ID;
  recipeId: ID;           // 기판의 레시피 (기판에서 따라옴)
  included: boolean;      // 측정 포함 여부
  memo: string;
}

export interface ArrayDef {
  id: ID;                 // 예: A
  name: string;
  batch: string;
  fabDate: string;
  memo: string;
  substrates: Substrate[];  // 어레이 = 여러 기판의 소자를 묶은 reservoir 구성
  devices: Device[];        // 기판 순서 → 기판 안 소자 순서
}

export interface Experiment {
  id: ID;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  seed: number;           // 기본 난수 시드 (소자 제작 = 소자별 실제 시간상수 생성에 사용)
  recipes: Recipe[];
  arrays: ArrayDef[];
  processAxis?: { name: string; unit: string } | null;   // 레시피끼리 주로 바꾼 공정 변수 (예: Annealing Temp, °C)
}

export interface PulseSettings {
  shape: 'square';
  preS: number;           // 펄스 전 기준 구간 [s]
  widthS: number;         // 펄스 폭 [s]
  relaxS: number;         // 펄스 종료 후 완화 기록 구간 [s]
  dtS: number;            // 기록 간격 [s]
  ampV?: number;          // 펄스 크기 [V] (게이트). 없으면 예전 기록(정규화 응답)
  vdV?: number;           // 드레인 전압 [V] (펄스 동안에도 일정). 없으면 −0.5 V로 본다(예전 기록)
}

export interface MeasureSettings {
  arrayIds: ID[];
  repeats: number;
  pulse: PulseSettings;
  noisePct: number;       // 정규화 응답 진폭(=1) 대비 측정 노이즈 표준편차 [%]
  seed: number;           // 측정 난수 시드 (반복마다 달라지는 측정 노이즈, 데모 실패에 사용)
  failRatePct: number;    // 데모용 측정 실패 확률 [%], 기본 0
}

export type JobStatus = 'pending' | 'running' | 'done' | 'failed' | 'aborted';
export type RunStatus = 'ready' | 'running' | 'paused' | 'completed' | 'aborted' | 'interrupted';

export interface RunSnapshot {
  experimentSeed: number;
  recipes: Recipe[];
  arrays: ArrayDef[];      // 측정 대상 어레이만, 포함된 소자만이 아니라 전체(미측정 표시용)
  settings: MeasureSettings;
  generatorVersion: string;
  fitVersion: string;
  instrument: { adapter: string; switch: string; note: string };
  carriedFromRunIndex?: number;  // 이 측정이 이전 측정 결과를 이어 쓴 경우 그 측정 번호
}

export interface LogEntry { t: number; level: 'info' | 'ok' | 'warn' | 'error'; msg: string }

export interface Run {
  id: ID;
  experimentId: ID;
  index: number;          // 실험 안에서의 실행 번호 (#1, #2 …)
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  status: RunStatus;
  snapshot: RunSnapshot;
  log: LogEntry[];
  addDeclined?: ID[];      // 판단이 '레시피 추가'였지만 사용자가 추가하지 않기로 한 어레이
}

export interface FitResult {
  valid: boolean;
  warning: string | null;
  failReason: string | null;
  estimatedTauS: number | null;
  baseline: number | null;
  amplitude: number | null;
  t0S: number;
  windowStartS: number;
  windowEndS: number;
  r2: number | null;
  rmse: number | null;
  snr: number | null;      // 적합 진폭 / 잔차 표준편차
  method: string;
}

export interface MeasurementJob {
  id: ID;                  // `${runId}|${arrayId}|${deviceId}|${repeat}`
  runId: ID;
  order: number;           // 큐 순서: 어레이 → 소자 → 반복
  arrayId: ID;
  deviceId: ID;
  recipeId: ID;
  repeatIndex: number;     // 1부터
  attempt: number;         // 1부터. 재시도할 때 1씩 늘어남
  status: JobStatus;
  failReason: string | null;
  startedAt: number | null;
  endedAt: number | null;
  fit: FitResult | null;
  sourceJobId?: ID;        // 이전 측정에서 이어 쓴 결과면 원래 작업 ID (파형은 그 ID로 저장돼 있다)
  sourceRunIndex?: number; // 이어 쓴 결과의 원래 측정 번호
}

export interface RawTrace {
  jobId: ID;
  runId: ID;
  dtS: number;
  t0S: number;             // 펄스 종료 시각 (완화 시작)
  y: Float32Array;         // 출력 감소량 (unit이 'mV'일 때) 또는 예전 기록의 정규화 응답 (단위 없음)
  unit?: 'mV';
}

// 데모 검증 정보: 생성에 쓴 실제 시간상수. 분석 화면 기본값에는 쓰지 않는다.
export interface TrueTau { arrayId: ID; deviceId: ID; trueTauS: number }

export interface RecipeStats { recipeId: ID; n: number; meanS: number | null; sdS: number | null; cv: number | null; minS: number | null; maxS: number | null }

export interface DeviceSummary {
  arrayId: ID; deviceId: ID; recipeId: ID; included: boolean;
  state: 'valid' | 'fit_failed' | 'measure_failed' | 'unmeasured' | 'excluded';
  repeatTausS: number[];       // 유효 반복값
  nRepeats: number; nValid: number; nFitFailed: number; nMeasureFailed: number;
  tauS: number | null;         // 대표값 = 유효 반복값의 중앙값
  repeatCv: number | null;     // 반복 측정 변동 (같은 소자)
}

export interface GapResult {
  computable: boolean;
  reason: string | null;
  ratio: number | null;        // 최대 공백 [배]
  lo: { deviceId: ID; tauS: number } | null;
  hi: { deviceId: ID; tauS: number } | null;
  rangeRatio: number | null;   // 실제 시간상수 범위 tau_max / tau_min [배]
}

export interface ArraySummary {
  runId: ID; arrayId: ID;
  partial: boolean;            // 측정이 끝나지 않았거나 대기·중단 작업이 남음
  counts: { devices: number; included: number; valid: number; fitFailed: number; measureFailed: number; unmeasured: number };
  recipes: RecipeStats[];
  gap: GapResult;
  devices: DeviceSummary[];
  betweenDeviceCv: number | null;   // 레시피 안 소자 간 편차의 평균(레시피별 CV 평균)
  repeatCvMedian: number | null;    // 반복 측정 변동의 중앙값
}
