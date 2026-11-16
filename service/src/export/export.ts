// 결과 내보내기. 모든 파일에 데모 여부·시드·ID·단위·방법 버전·적합 상태를 넣는다.
import type { Experiment, MeasurementJob, RawTrace, Run } from '../domain/types';
import { summarize } from '../core/analysis';
import { APP_VERSION, ANALYSIS_VERSION } from '../core/version';

const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows: unknown[][]) => rows.map(r => r.map(esc).join(',')).join('\n') + '\n';
const num = (x: number | null | undefined, d = 6) => x == null || !isFinite(x) ? '' : Number(x.toPrecision(d));
const ms = (s: number | null | undefined) => s == null ? '' : num(s * 1e3, 6);

export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿' + text], { type });          // BOM: 엑셀에서 한글이 깨지지 않게
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const subOf = (r: Run, arrayId: string, deviceId: string) => r.snapshot.arrays.find(a => a.id === arrayId)?.devices.find(d => d.id === deviceId)?.substrateId ?? '';
const common = (e: Experiment, r: Run) => ({ demo: true, experiment_id: e.id, run_id: r.id, experiment_seed: r.snapshot.experimentSeed, measurement_seed: r.snapshot.settings.seed });

export function experimentJson(e: Experiment, r: Run): string {
  return JSON.stringify({
    demo: true, note: '데모 모드 · 실제 장비 미연결. 모든 파형과 분석 결과는 합성 데이터에서 계산했다.',
    app_version: APP_VERSION, exported_at: new Date().toISOString(),
    units: { time: 's (화면은 ms)', response: '정규화 완화 응답 (단위 없음)', noise: '정규화 응답 진폭 대비 표준편차 %', cv: '비율 (0.1 = 10%)' },
    demo_only_fields: 'recipes[].demoTauS, recipes[].demoCv, experiment.seed: 모의 장비가 소자를 흉내 내는 데 쓴 값이다. 측정값이 아니다. τ 결과는 fits·devices CSV의 estimated_tau다.',
    experiment: e,
    run: { id: r.id, index: r.index, status: r.status, created_at: new Date(r.createdAt).toISOString(),
      started_at: r.startedAt && new Date(r.startedAt).toISOString(), ended_at: r.endedAt && new Date(r.endedAt).toISOString(),
      snapshot: r.snapshot },
    methods: { generator: r.snapshot.generatorVersion, fit: r.snapshot.fitVersion, analysis: ANALYSIS_VERSION,
      device_variation: '평균 배율 1인 로그정규 분포, σ = sqrt(ln(1 + CV²)), μ = −σ²/2',
      measurement_noise: '반복마다 독립인 가우시안, 표준편차 = noise_pct/100 (정규화 진폭 1 기준)' },
  }, null, 2);
}

export function tracesCsv(e: Experiment, r: Run, jobs: MeasurementJob[], traces: RawTrace[]): string {
  const c = common(e, r), byId = new Map(traces.map(t => [t.jobId, t]));
  const rows: unknown[][] = [['demo', 'experiment_id', 'run_id', 'array_id', 'substrate_id', 'device_id', 'recipe_id', 'repeat_index', 'attempt', 'experiment_seed', 'measurement_seed', 'generator_version', 't_ms', 'pulse_off_ms', 'response_norm', 'response_unit']];
  for (const j of jobs) {
    const t = byId.get(j.sourceJobId ?? j.id); if (!t) continue;      // 이어 쓴 결과는 원래 측정의 파형
    for (let i = 0; i < t.y.length; i++)
      rows.push([c.demo, c.experiment_id, t.runId, j.arrayId, subOf(r, j.arrayId, j.deviceId), j.deviceId, j.recipeId, j.repeatIndex, j.attempt, c.experiment_seed, c.measurement_seed, r.snapshot.generatorVersion,
        num(i * t.dtS * 1e3, 8), num(t.t0S * 1e3, 8), num(t.y[i], 7), 'normalized (unitless)']);
  }
  return csv(rows);
}

export function fitsCsv(e: Experiment, r: Run, jobs: MeasurementJob[]): string {
  const c = common(e, r);
  const rows: unknown[][] = [['demo', 'experiment_id', 'run_id', 'array_id', 'substrate_id', 'device_id', 'recipe_id', 'repeat_index', 'attempt', 'experiment_seed', 'measurement_seed', 'fit_version',
    'job_status', 'measure_fail_reason', 'fit_valid', 'fit_warning', 'fit_fail_reason', 'estimated_tau_ms', 'baseline', 'amplitude', 'fit_window_start_ms', 'fit_window_end_ms', 'r2', 'rmse', 'snr']];
  for (const j of jobs) {
    const f = j.fit;
    rows.push([c.demo, c.experiment_id, c.run_id, j.arrayId, subOf(r, j.arrayId, j.deviceId), j.deviceId, j.recipeId, j.repeatIndex, j.attempt, c.experiment_seed, c.measurement_seed, r.snapshot.fitVersion,
      j.status, j.status === 'done' ? '' : j.failReason ?? '', f ? f.valid : '', f?.warning ?? '', f?.failReason ?? '', ms(f?.estimatedTauS),
      num(f?.baseline), num(f?.amplitude), ms(f?.windowStartS), ms(f?.windowEndS), num(f?.r2), num(f?.rmse), num(f?.snr)]);
  }
  return csv(rows);
}

export function deviceCsv(e: Experiment, r: Run, jobs: MeasurementJob[]): string {
  const c = common(e, r);
  const rows: unknown[][] = [['demo', 'experiment_id', 'run_id', 'array_id', 'substrate_id', 'device_id', 'recipe_id', 'included', 'state', 'n_repeats', 'n_valid', 'n_fit_failed', 'n_measure_failed', 'tau_representative_ms (median)', 'repeat_cv', 'analysis_version']];
  for (const aid of r.snapshot.settings.arrayIds) {
    const s = summarize(r, jobs, aid);
    for (const d of s.devices) rows.push([c.demo, c.experiment_id, c.run_id, aid, subOf(r, aid, d.deviceId), d.deviceId, d.recipeId, d.included, d.state, d.nRepeats, d.nValid, d.nFitFailed, d.nMeasureFailed, ms(d.tauS), num(d.repeatCv), ANALYSIS_VERSION]);
  }
  return csv(rows);
}

export function summaryCsv(e: Experiment, r: Run, jobs: MeasurementJob[]): string {
  const c = common(e, r), st = r.snapshot.settings, p = st.pulse;
  const rows: unknown[][] = [['demo', 'experiment_id', 'run_id', 'array_id', 'partial_result', 'N_devices', 'N_included', 'G_recipes', 'n_valid', 'n_fit_failed', 'n_measure_failed', 'n_unmeasured',
    'tau_min_ms', 'tau_max_ms', 'tau_range_ratio', 'max_gap_ratio', 'max_gap_lo_device', 'max_gap_lo_tau_ms', 'max_gap_hi_device', 'max_gap_hi_tau_ms', 'max_gap_note',
    'recipe_id', 'recipe_n_valid', 'recipe_mean_tau_ms', 'recipe_sd_tau_ms', 'recipe_cv', 'repeats', 'pulse_width_ms', 'relax_ms', 'dt_ms', 'noise_pct', 'experiment_seed', 'measurement_seed', 'analysis_version']];
  for (const aid of st.arrayIds) {
    const s = summarize(r, jobs, aid), g = s.gap;
    const valid = s.devices.filter(d => d.state === 'valid').map(d => d.tauS!);
    const G = new Set(r.snapshot.arrays.find(a => a.id === aid)!.devices.map(d => d.recipeId)).size;
    for (const rs of s.recipes)
      rows.push([c.demo, c.experiment_id, c.run_id, aid, s.partial, s.counts.devices, s.counts.included, G, s.counts.valid, s.counts.fitFailed, s.counts.measureFailed, s.counts.unmeasured,
        valid.length ? ms(Math.min(...valid)) : '', valid.length ? ms(Math.max(...valid)) : '', num(g.rangeRatio), num(g.ratio), g.lo?.deviceId ?? '', ms(g.lo?.tauS), g.hi?.deviceId ?? '', ms(g.hi?.tauS), g.reason ?? '',
        rs.recipeId, rs.n, ms(rs.meanS), ms(rs.sdS), num(rs.cv), st.repeats, ms(p.widthS), ms(p.relaxS), ms(p.dtS), st.noisePct, c.experiment_seed, c.measurement_seed, ANALYSIS_VERSION]);
  }
  return csv(rows);
}

export function logText(e: Experiment, r: Run): string {
  const head = [`# OECT Array Lab 실행 로그 (데모 모드 · 실제 장비 미연결)`, `# experiment_id=${e.id} run_id=${r.id} run_index=${r.index} status=${r.status}`,
    `# experiment_seed=${r.snapshot.experimentSeed} measurement_seed=${r.snapshot.settings.seed}`, `# generator=${r.snapshot.generatorVersion}`, `# fit=${r.snapshot.fitVersion}`, ''];
  return head.join('\n') + r.log.map(l => `${new Date(l.t).toISOString()}\t${l.level}\t${l.msg}`).join('\n') + '\n';
}
