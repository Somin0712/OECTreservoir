// IndexedDB 저장소. 실험·실행·작업(적합 결과 포함)·원시 파형을 따로 저장한다.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Experiment, MeasurementJob, RawTrace, Run } from '../domain/types';

interface LabDB extends DBSchema {
  experiments: { key: string; value: Experiment };
  runs: { key: string; value: Run; indexes: { byExperiment: string } };
  jobs: { key: string; value: MeasurementJob; indexes: { byRun: string } };
  traces: { key: string; value: RawTrace; indexes: { byRun: string } };
  meta: { key: string; value: { key: string; value: unknown } };
}

let dbp: Promise<IDBPDatabase<LabDB>> | null = null;
export function db() {
  if (!dbp) dbp = openDB<LabDB>('oect-array-lab', 1, {
    upgrade(d) {
      d.createObjectStore('experiments', { keyPath: 'id' });
      d.createObjectStore('runs', { keyPath: 'id' }).createIndex('byExperiment', 'experimentId');
      d.createObjectStore('jobs', { keyPath: 'id' }).createIndex('byRun', 'runId');
      d.createObjectStore('traces', { keyPath: 'jobId' }).createIndex('byRun', 'runId');
      d.createObjectStore('meta', { keyPath: 'key' });
    },
  });
  return dbp;
}

export const loadExperiments = async () => (await db()).getAll('experiments');
export const saveExperiment = async (e: Experiment) => { await (await db()).put('experiments', e); };
export async function deleteExperiment(id: string) {
  const d = await db();
  const runs = await d.getAllFromIndex('runs', 'byExperiment', id);
  for (const r of runs) await deleteRun(r.id);
  await d.delete('experiments', id);
}
export const loadRuns = async () => (await db()).getAll('runs');
export const saveRun = async (r: Run) => { await (await db()).put('runs', r); };
export async function deleteRun(runId: string) {
  const d = await db();
  const tx = d.transaction(['runs', 'jobs', 'traces'], 'readwrite');
  for (const k of await tx.objectStore('jobs').index('byRun').getAllKeys(runId)) await tx.objectStore('jobs').delete(k);
  for (const k of await tx.objectStore('traces').index('byRun').getAllKeys(runId)) await tx.objectStore('traces').delete(k);
  await tx.objectStore('runs').delete(runId);
  await tx.done;
}
export const loadJobs = async (runId: string) => (await db()).getAllFromIndex('jobs', 'byRun', runId);
export const loadAllJobs = async () => (await db()).getAll('jobs');
export async function saveJobs(jobs: MeasurementJob[]) {
  const d = await db(); const tx = d.transaction('jobs', 'readwrite');
  for (const j of jobs) tx.store.put(j);
  await tx.done;
}
export const saveTrace = async (t: RawTrace) => { await (await db()).put('traces', t); };
export const loadTrace = async (jobId: string) => (await db()).get('traces', jobId);
export const loadTraces = async (runId: string) => (await db()).getAllFromIndex('traces', 'byRun', runId);
export const getMeta = async <T>(key: string) => (await (await db()).get('meta', key))?.value as T | undefined;
export const setMeta = async (key: string, value: unknown) => { await (await db()).put('meta', { key, value }); };

// 전체 초기화: 연결을 닫고 데이터베이스를 통째로 지운다. 다음에 열 때 빈 상태에서 다시 만든다.
export async function wipeAll() {
  if (dbp) { (await dbp).close(); dbp = null; }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('oect-array-lab');
    req.onsuccess = () => resolve(); req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();          // 다른 탭이 열려 있어도 그 탭이 닫히면 삭제된다
  });
}
