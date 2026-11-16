// 장비 제어 인터페이스. 이번 데모는 Mock 구현만 있다.
// 실제 연동 시 이 두 인터페이스를 구현하는 어댑터(예: PyVISA를 쓰는 로컬 백엔드와 통신하는 HTTP 어댑터)로 바꾼다.
// 계측기(소스·측정)와 소자 선택(스위치·매트릭스)은 서로 다른 장비일 수 있으므로 인터페이스를 나눈다.
import type { PulseSettings } from '../domain/types';

export interface InstrumentCapabilities {
  adapter: string;               // 화면 표시용 이름
  simulated: boolean;            // true면 모의 장비
  observable: string;            // 관측량 (데모: 정규화 완화 응답)
  channels: number;
  minDtS: number;
  maxPoints: number;
  note: string;
}

export interface MeasurementConfig { pulse: PulseSettings; noisePct: number; seed: number; failRatePct: number }
export interface MeasurementRequest { arrayId: string; deviceId: string; repeatIndex: number; attempt: number }
export interface MeasurementData { dtS: number; t0S: number; y: Float32Array }
export type InstrumentState = 'disconnected' | 'connected' | 'configured' | 'measuring' | 'error';

export interface InstrumentAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getCapabilities(): InstrumentCapabilities;
  configureMeasurement(cfg: MeasurementConfig): Promise<void>;
  runMeasurement(req: MeasurementRequest): Promise<MeasurementData>;   // 실패하면 InstrumentError를 던진다
  abort(): Promise<void>;
  getStatus(): InstrumentState;
}

export interface SwitchAdapter {
  selectDevice(arrayId: string, deviceId: string): Promise<void>;
  releaseDevice(): Promise<void>;
  getSwitchStatus(): { selected: { arrayId: string; deviceId: string } | null; simulated: boolean; name: string };
}

export class InstrumentError extends Error {
  constructor(message: string, readonly retryable = true) { super(message); }
}
