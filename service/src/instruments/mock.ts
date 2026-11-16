// 모의 장비. 실제 장비와 통신하지 않는다.
// MockBench가 run 스냅샷으로 "가상 소자"를 들고 있고, 모의 스위치가 고른 소자를 모의 계측기가 측정한다.
import type { InstrumentAdapter, InstrumentCapabilities, InstrumentState, MeasurementConfig, MeasurementData, MeasurementRequest, SwitchAdapter } from './types';
import { InstrumentError } from './types';
import type { RunSnapshot } from '../domain/types';
import { trueTauS, demoFailure } from '../core/generate';
import { synthesize } from '../workers/client';

export class MockBench {
  constructor(readonly snapshot: RunSnapshot) {}
  trueTau(arrayId: string, deviceId: string): number {
    const a = this.snapshot.arrays.find(x => x.id === arrayId);
    const d = a?.devices.find(x => x.id === deviceId);
    const r = d && this.snapshot.recipes.find(x => x.id === d.recipeId);
    if (!r) throw new InstrumentError(`가상 소자 ${arrayId}/${deviceId}를 찾을 수 없음`, false);
    return trueTauS(this.snapshot.experimentSeed, arrayId, deviceId, r);
  }
}

export class MockSwitchAdapter implements SwitchAdapter {
  selected: { arrayId: string; deviceId: string } | null = null;
  async selectDevice(arrayId: string, deviceId: string) { this.selected = { arrayId, deviceId }; }
  async releaseDevice() { this.selected = null; }
  getSwitchStatus() { return { selected: this.selected, simulated: true, name: '모의 소자 선택 스위치' }; }
}

export class MockInstrumentAdapter implements InstrumentAdapter {
  private state: InstrumentState = 'disconnected';
  private cfg: MeasurementConfig | null = null;
  private bench: MockBench | null = null;
  constructor(private sw: MockSwitchAdapter) {}
  attachBench(b: MockBench | null) { this.bench = b; }
  async connect() { this.state = 'connected'; }
  async disconnect() { this.state = 'disconnected'; this.cfg = null; }
  getCapabilities(): InstrumentCapabilities {
    return { adapter: '모의 계측기 어댑터', simulated: true, observable: '정규화 완화 응답 (단위 없음, 합성 데이터)', channels: 1,
      minDtS: 1e-5, maxPoints: 200000, note: '특정 Keithley 모델과의 호환을 뜻하지 않는다. 실제 연동 전 모델·채널·명령 체계를 확인해야 한다.' };
  }
  async configureMeasurement(cfg: MeasurementConfig) {
    if (this.state === 'disconnected') throw new InstrumentError('장비가 연결되지 않음', false);
    this.cfg = cfg; this.state = 'configured';
  }
  async runMeasurement(req: MeasurementRequest): Promise<MeasurementData> {
    if (!this.cfg || !this.bench) throw new InstrumentError('측정 조건이 설정되지 않음', false);
    const sel = this.sw.getSwitchStatus().selected;
    if (!sel || sel.arrayId !== req.arrayId || sel.deviceId !== req.deviceId) throw new InstrumentError('선택된 소자와 측정 요청이 다름', false);
    this.state = 'measuring';
    try {
      const key = { runSeed: this.cfg.seed, arrayId: req.arrayId, deviceId: req.deviceId, repeatIndex: req.repeatIndex };
      if (demoFailure(this.cfg.failRatePct, key, req.attempt)) throw new InstrumentError('모의 측정 실패 (데모 실패율 설정에 따른 가상 오류)');
      return await synthesize({ trueTauS: this.bench.trueTau(req.arrayId, req.deviceId), pulse: this.cfg.pulse, noisePct: this.cfg.noisePct, ...key });
    } finally { this.state = 'configured'; }
  }
  async abort() { if (this.state === 'measuring') this.state = 'configured'; }
  getStatus() { return this.state; }
}
