// Python 버전 연결. `npm run build:python`으로 만든 화면은 계산을 브라우저 대신 Python 서버(service-python/main.py)에 맡긴다.
// 웹 버전(기본 빌드)에서는 PYTHON이 false라서 이 파일의 fetch는 한 번도 불리지 않는다.
export const PYTHON = import.meta.env.VITE_BACKEND === 'python';

export async function py<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) {
    let msg = `${r.status}`;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch { /* 본문 없음 */ }
    throw new Error(`Python 서버 계산 실패 (${path}): ${msg}`);
  }
  return r.json() as Promise<T>;
}

// JSON에는 NaN이 없어서 서버는 null로 보낸다 → 그래프에서 끊기도록 NaN으로 되돌린다
export const toF64 = (a: (number | null)[]) => Float64Array.from(a, v => (v == null ? NaN : v));
