// 측정 큐의 순수 함수들 (화면·저장과 분리해 테스트한다).
// 큐 순서: 어레이(설정에서 고른 순서) → 기판 → 소자(기판 안 순서, 측정 포함 소자만) → 반복 번호
import type { JobStatus, MeasurementJob, RunSnapshot } from '../domain/types';

export const jobId = (runId: string, arrayId: string, deviceId: string, rep: number) => `${runId}|${arrayId}|${deviceId}|${rep}`;

// carried: 이전 측정에서 이어 쓰는 결과 (어레이|소자 → 그 소자의 완료 작업들). 이어 쓰는 소자는 다시 측정하지 않는다.
export function buildJobs(runId: string, snap: RunSnapshot, carried: Map<string, MeasurementJob[]> = new Map(), carriedRunIndex?: number): MeasurementJob[] {
  const out: MeasurementJob[] = [];
  for (const aid of snap.settings.arrayIds) {
    const a = snap.arrays.find(x => x.id === aid); if (!a) continue;
    for (const d of a.devices) {
      if (!d.included) continue;
      const prev = carried.get(`${aid}|${d.id}`);
      if (prev?.length) {
        for (const j of prev) out.push({ ...j, id: jobId(runId, aid, d.id, j.repeatIndex), runId, order: out.length,
          sourceJobId: j.sourceJobId ?? j.id, sourceRunIndex: j.sourceRunIndex ?? carriedRunIndex });
        continue;
      }
      for (let r = 1; r <= snap.settings.repeats; r++)
        out.push({ id: jobId(runId, aid, d.id, r), runId, order: out.length, arrayId: aid, deviceId: d.id, recipeId: d.recipeId,
          repeatIndex: r, attempt: 1, status: 'pending', failReason: null, startedAt: null, endedAt: null, fit: null });
    }
  }
  return out;
}

export const nextPending = (jobs: MeasurementJob[]) =>
  jobs.filter(j => j.status === 'pending').sort((a, b) => a.order - b.order)[0] ?? null;

export function countJobs(jobs: MeasurementJob[]) {
  const c: Record<JobStatus, number> = { pending: 0, running: 0, done: 0, failed: 0, aborted: 0 };
  for (const j of jobs) c[j.status]++;
  const fitFailed = jobs.filter(j => j.status === 'done' && j.fit && !j.fit.valid).length;
  return { ...c, total: jobs.length, finished: c.done + c.failed, fitFailed };
}

// 중단: 측정 중이던 작업은 '중단', 대기 작업은 그대로 '대기'로 둔다 (실행하지 않은 작업을 완료로 처리하지 않음)
export const abortJobs = (jobs: MeasurementJob[], now: number) =>
  jobs.map(j => j.status === 'running' ? { ...j, status: 'aborted' as const, endedAt: now, failReason: '사용자 중단' } : j);

// 이어서 측정: 중단된 작업을 다시 대기로 (시도 번호 +1). 측정 데이터는 시도 번호와 무관하므로 같은 소자·반복이면 같은 파형이 나온다.
export const requeueAborted = (jobs: MeasurementJob[]) =>
  jobs.map(j => j.status === 'aborted' ? { ...j, status: 'pending' as const, attempt: j.attempt + 1, failReason: null, startedAt: null, endedAt: null } : j);

// 실패 재시도: 측정 실패 작업만 다시 대기로 (시도 번호 +1). 적합 실패는 측정은 끝났으므로 대상이 아니다.
export const requeueFailed = (jobs: MeasurementJob[]) =>
  jobs.map(j => j.status === 'failed' ? { ...j, status: 'pending' as const, attempt: j.attempt + 1, failReason: null, startedAt: null, endedAt: null } : j);

// 새로고침 등으로 실행이 끊겼을 때: 측정 중 작업은 '중단'으로 (자동으로 계속 진행된 것처럼 처리하지 않음)
export const recoverJobs = (jobs: MeasurementJob[], now: number) =>
  jobs.map(j => j.status === 'running' ? { ...j, status: 'aborted' as const, endedAt: now, failReason: '페이지를 닫거나 새로고침해 측정이 끊김' } : j);

// 이전 측정에서 이어 쓸 수 있는 결과: 같은 어레이·같은 소자 ID·같은 레시피이고, 그 측정에서 끝난(완료) 작업만.
// 실패·중단·대기 작업이 섞인 소자는 이어 쓰지 않고 다시 측정한다.
// τ를 바꿀 수 있는 측정 조건 (게이트 펄스 크기·길이, 드레인 전압). 하나라도 다르면 결과를 섞어 쓰지 않는다.
export function conditionDiff(a: RunSnapshot, b: RunSnapshot): string[] {
  const pa = a.settings.pulse, pb = b.settings.pulse, out: string[] = [];
  if ((pa.ampV ?? null) !== (pb.ampV ?? null)) out.push(`게이트 펄스 크기 ${pa.ampV != null ? pa.ampV + ' V' : '기록 없음'} → ${pb.ampV ?? '—'} V`);
  if ((pa.vdV ?? -0.5) !== (pb.vdV ?? -0.5)) out.push(`드레인 전압 ${pa.vdV ?? -0.5} V → ${pb.vdV ?? -0.5} V`);
  if (Math.abs(pa.widthS - pb.widthS) > 1e-12) out.push(`펄스 길이 ${+(pa.widthS * 1e3).toFixed(3)} ms → ${+(pb.widthS * 1e3).toFixed(3)} ms`);
  return out;
}
export const samePulseAmp = (a: RunSnapshot, b: RunSnapshot) => conditionDiff(a, b).length === 0;
// 데모: 모의 장비가 소자를 만드는 값(레시피 τ·편차, 제작 시드)이 그대로인가
export const sameDemoRecipe = (a: RunSnapshot, b: RunSnapshot, rid: string) => {
  const ra = a.recipes.find(r => r.id === rid), rb = b.recipes.find(r => r.id === rid);
  return !!ra && !!rb && ra.demoTauS === rb.demoTauS && ra.demoCv === rb.demoCv && a.experimentSeed === b.experimentSeed;
};
export function carryable(prevSnap: RunSnapshot, prevJobs: MeasurementJob[], snap: RunSnapshot): Map<string, MeasurementJob[]> {
  const out = new Map<string, MeasurementJob[]>();
  if (!samePulseAmp(prevSnap, snap)) return out;      // 측정 조건(펄스 크기·길이, V_D)이 다르면 τ가 달라질 수 있어 섞어 쓰지 않는다
  for (const aid of snap.settings.arrayIds) {
    const a = snap.arrays.find(x => x.id === aid), pa = prevSnap.arrays.find(x => x.id === aid); if (!a || !pa) continue;
    for (const d of a.devices) {
      const pd = pa.devices.find(x => x.id === d.id); if (!pd || pd.recipeId !== d.recipeId || !d.included) continue;
      if (!sameDemoRecipe(prevSnap, snap, d.recipeId)) continue;       // 모의 장비 설정(τ·편차)이 바뀐 레시피는 다시 잰다
      const js = prevJobs.filter(j => j.arrayId === aid && j.deviceId === d.id);
      if (js.length && js.every(j => j.status === 'done') && js.some(j => j.fit?.valid)) out.set(`${aid}|${d.id}`, js);
    }
  }
  return out;
}
