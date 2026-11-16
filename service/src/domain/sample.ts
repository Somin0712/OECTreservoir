// 샘플 실험을 "이미 측정이 끝난 상태"로 만든다.
// 측정 화면에서 돌리는 것과 같은 모의 장비 계산(같은 시드·같은 키)과 같은 적합을 써서, 같은 조건으로 다시 측정하면 같은 결과가 나온다.
import type { Experiment, MeasurementJob, RawTrace, Run, RunSnapshot, LogEntry } from './types';
import { DEFAULT_SETTINGS, sampleExperiment, uid } from './model';
import { buildJobs } from '../run/queue';
import { measuredResponse, pulseOffS, traceLength, trueTauS } from '../core/generate';
import { fitRelaxation } from '../core/fit';
import { GENERATOR_VERSION, FIT_VERSION } from '../core/version';

export function measuredSample(): { exp: Experiment; run: Run; jobs: MeasurementJob[]; traces: RawTrace[] } {
  const exp = sampleExperiment();
  const settings = { ...DEFAULT_SETTINGS, pulse: { ...DEFAULT_SETTINGS.pulse }, arrayIds: exp.arrays.map(a => a.id), seed: exp.seed };
  const snapshot: RunSnapshot = structuredClone({
    experimentSeed: exp.seed, recipes: exp.recipes, arrays: exp.arrays, settings, generatorVersion: GENERATOR_VERSION, fitVersion: FIT_VERSION,
    instrument: { adapter: '모의 계측기 어댑터', switch: '모의 소자 선택 스위치', note: '데모 모드 · 실제 장비 미연결 (샘플: 측정 완료 상태로 제공)' },
  });
  const runId = uid('run');
  const durS = (traceLength(settings.pulse) - 1) * settings.pulse.dtS;
  const t0 = Date.now() - 60 * 60 * 1000;                  // 한 시간 전에 측정했다고 가정
  const jobs = buildJobs(runId, snapshot), traces: RawTrace[] = [], log: LogEntry[] = [];
  log.push({ t: t0, level: 'info', msg: `측정 큐 생성: 작업 ${jobs.length}개 (어레이 ${settings.arrayIds.join('·')}, 반복 ${settings.repeats}회)` });
  log.push({ t: t0 + 500, level: 'info', msg: '측정 시작' });
  let t = t0 + 1000;
  const done = jobs.map(j => {
    const a = snapshot.arrays.find(x => x.id === j.arrayId)!, d = a.devices.find(x => x.id === j.deviceId)!;
    const r = snapshot.recipes.find(x => x.id === d.recipeId)!;
    const tau = trueTauS(exp.seed, j.arrayId, j.deviceId, r);
    const y = measuredResponse(tau, settings.pulse, settings.noisePct, { runSeed: settings.seed, arrayId: j.arrayId, deviceId: j.deviceId, repeatIndex: j.repeatIndex });
    const fit = fitRelaxation(y, settings.pulse.dtS, pulseOffS(settings.pulse));
    traces.push({ jobId: j.id, runId, dtS: settings.pulse.dtS, t0S: pulseOffS(settings.pulse), y, unit: 'mV' });
    const startedAt = t; t += durS * 1000 + 150;
    log.push({ t, level: fit.valid ? 'ok' : 'warn', msg: fit.valid ? `측정 완료: ${j.arrayId} / ${j.deviceId} / 반복 ${j.repeatIndex} · τ 추정 ${(fit.estimatedTauS! * 1e3).toPrecision(3)} ms` : `측정 완료, 적합 실패: ${j.arrayId} / ${j.deviceId} / 반복 ${j.repeatIndex} · ${fit.failReason}` });
    return { ...j, status: 'done' as const, startedAt, endedAt: t, fit };
  });
  log.push({ t, level: 'ok', msg: `측정 완료: 완료 ${done.length} · 실패 0 · 적합 실패 ${done.filter(j => !j.fit.valid).length}` });
  const run: Run = { id: runId, experimentId: exp.id, index: 1, createdAt: t0, startedAt: t0 + 500, endedAt: t, status: 'completed', snapshot, log };
  return { exp, run, jobs: done, traces };
}
