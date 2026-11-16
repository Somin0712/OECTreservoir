// 소자 하나의 반복 파형과 적합 결과. 표나 분포 그림에서 소자를 누를 때만 연다 (모든 소자를 같은 방식으로 본다).
import { useEffect, useMemo } from 'react';
import type { Run } from '../../domain/types';
import { useJobs, useTraces } from '../hooks';
import { TraceChart, type TraceSeries } from '../charts/charts';
import { fmtMs, fmtPct, REPEAT_COLORS, JOB_LABEL } from '../format';
import { median } from '../../core/analysis';

export function DeviceModal({ run, arrayId, deviceId, onClose }: { run: Run; arrayId: string; deviceId: string; onClose: () => void }) {
  const jobs = useJobs(run.id);
  const dj = useMemo(() => jobs.filter(j => j.arrayId === arrayId && j.deviceId === deviceId).sort((a, b) => a.repeatIndex - b.repeatIndex), [jobs, arrayId, deviceId]);
  const tid = (j: { id: string; sourceJobId?: string }) => j.sourceJobId ?? j.id;
  const traces = useTraces(dj.filter(j => j.status === 'done').map(tid));
  const dev = run.snapshot.arrays.find(a => a.id === arrayId)?.devices.find(d => d.id === deviceId);
  const p = run.snapshot.settings.pulse;
  const series: TraceSeries[] = dj.flatMap((j, k) => traces[tid(j)] ? [{ label: `반복 ${j.repeatIndex}${j.sourceRunIndex ? ` (측정 #${j.sourceRunIndex})` : ''}`, color: REPEAT_COLORS[k % REPEAT_COLORS.length], y: traces[tid(j)].y, dtS: traces[tid(j)].dtS, fit: j.fit }] : []);
  const taus = dj.flatMap(j => j.fit?.valid ? [j.fit.estimatedTauS!] : []);
  const med = median(taus);
  const cv = taus.length > 1 ? Math.sqrt(taus.reduce((s, t) => s + (t - taus.reduce((a, b) => a + b, 0) / taus.length) ** 2, 0) / (taus.length - 1)) / (taus.reduce((a, b) => a + b, 0) / taus.length) : null;
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={`소자 ${deviceId} 파형`}>
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-xl bg-white shadow-2xl sm:rounded-xl" onClick={e => e.stopPropagation()} data-testid="device-modal">
        <div className="flex items-center gap-3 border-b border-ink-200 px-5 py-3">
          <h2 className="flex-1 text-lg font-semibold">소자 {deviceId} <span className="text-sm font-normal text-ink-500">· 기판 {dev?.substrateId} · 레시피 {dev?.recipeId}</span></h2>
          <button onClick={onClose} className="rounded px-2 text-2xl leading-none text-ink-500 hover:bg-ink-100" aria-label="닫기">×</button>
        </div>
        <div className="space-y-3 p-5">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span>소자 τ (반복 {taus.length}회 중앙값) <b className="tabular-nums">{fmtMs(med)}</b></span>
            <span>반복 측정 변동 <b className="tabular-nums">{fmtPct(cv)}</b></span>
            <span className="text-xs text-ink-500">측정 조건 V_G {p.ampV ?? '—'} V · V_D {p.vdV ?? -0.5} V · 펄스 {+(p.widthS * 1e3).toFixed(3)} ms</span>
            {dev?.memo && <span className="text-ink-500">메모: {dev.memo}</span>}
          </div>
          {series.length ? <TraceChart traces={series} pulseOnS={p.preS} pulseOffS={p.preS + p.widthS} ampV={p.ampV} height={260} testId="modal-trace" /> : <p className="text-sm text-ink-500">저장된 파형이 없다.</p>}
          <table className="w-full text-sm"><thead className="text-left text-xs text-ink-500"><tr><th className="py-1">반복</th><th>상태</th><th>τ</th><th>R²</th><th>SNR</th><th>판정</th></tr></thead>
            <tbody>{dj.map(j => <tr key={j.id} className="border-t border-ink-100"><td className="py-1">{j.repeatIndex}</td><td>{JOB_LABEL[j.status]}</td>
              <td className="tabular-nums">{j.fit?.valid ? fmtMs(j.fit.estimatedTauS) : '—'}</td><td className="tabular-nums">{j.fit?.r2?.toFixed(3) ?? '—'}</td><td className="tabular-nums">{j.fit?.snr != null ? j.fit.snr.toFixed(0) : '—'}</td>
              <td className="text-xs">{j.status === 'failed' ? `측정 실패: ${j.failReason}` : j.status !== 'done' ? '미측정' : j.fit?.valid ? (j.fit.warning ?? '유효') : `적합 실패: ${j.fit?.failReason}`}</td></tr>)}</tbody></table>
          <p className="text-xs text-ink-500">점선 = 펄스가 꺼진 뒤 완화 구간을 y = baseline + amplitude·exp(−(t − t₀)/τ)로 적합한 곡선. 모든 소자에 같은 방법을 쓴다.</p>
        </div>
      </div>
    </div>
  );
}
