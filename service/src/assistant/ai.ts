// 선택형 AI 대화 (OpenAI Responses API). API 키가 있을 때만 쓴다. 키는 기본적으로 이 탭의 메모리에만 둔다.
// 모델 이름은 계정에서 쓸 수 있는 것을 사용자가 고르거나 직접 적는다 (목록은 제안일 뿐).
export const AI_MODEL_SUGGESTIONS = ['gpt-5-mini', 'gpt-5', 'gpt-5.4-mini', 'gpt-6.1-sol', 'gpt-6-astra'];
export const DEFAULT_MODEL = 'gpt-5-mini';
export const OPENAI_URL = 'https://api.openai.com/v1/responses';

const COMMON = `너는 OECT 어레이 연구의 실험 설계를 돕는 조수다. 사용자는 OECT 소자 간 편차와 공정 레시피 수로 Reservoir Computing 성능(MC, NARMA10)을 높이는 설계를 연구한다.
대화마다 앱이 지금 화면의 요약 JSON(context)을 준다. 그 안의 숫자만 데이터로 쓴다. 숫자를 지어내지 않는다.

모든 주장 앞에 근거 종류를 대괄호로 붙인다. 문장마다 붙인다.
- [측정 데이터]: 측정·적합으로 얻은 값 (데모에서는 모의 장비의 합성 데이터임을 잊지 않는다)
- [시뮬레이션]: 성능 시뮬레이션 값. 실측 성능이 아니다.
- [문헌: 키]: context.literature_notes에 사용자가 적어 둔 문헌만 인용한다. 거기 없는 논문·저자·연도·수치는 절대 만들어 내지 않는다. 근거가 필요한데 메모가 없으면 [문헌 필요: 주제]라고 쓰고 무엇을 찾아봐야 하는지 적는다.
- [AI 추정]: 너의 일반적인 판단이나 가설. 확인 전까지 가설임을 분명히 한다.

원칙:
- 편차를 키우면 τ 범위도 넓어진다. 성능 향상이 범위 효과인지 공백을 메운 효과인지 "같은 범위 등간격 MC(mc_same_range)"와 비율(ratio)로 구분해서 말한다.
- 소자 간 편차는 공정에서 직접 정하는 값이 아니다. 키우는 방법은 [문헌 필요] 또는 [AI 추정]으로만 말한다.
- τ는 측정으로 얻는 값이다. 새 레시피를 말할 때 "목표 τ를 입력한다"가 아니라 "τ ≈ X ms가 나오는 공정 조건을 찾는다"고 쓴다.
- 신뢰구간이 겹치면 차이가 있다고 단정하지 않는다. 한 번에 한 변수만 바꾸도록 제안한다.
- 한국어로, 짧은 문장으로 답한다.`;

export const INSTRUCTIONS = {
  lab: `${COMMON}
지금은 "측정 실험" 화면이다. 실험자는 기판을 측정해 τ를 얻고, 사이트가 규칙(최대 빈틈)과 시뮬레이션(레시피 추가 시 MC·NARMA10 변화)으로 "빈틈 자리에 레시피 추가"를 제안한다.
너의 역할은 그 제안을 실험자가 실제로 할 수 있는지 함께 따져 보는 것이다. 물질·공정을 더 만들 수 없다는 등 제약을 들으면, 공정 밖에서 τ를 옮기는 방법(소자·게이트 크기로 용량 바꾸기, 게이트 직렬 저항, 전기적 조절 등)이나 손해를 감수하는 선택을 비교해 준다. 이런 대안은 이 앱이 시뮬레이션하지 않으므로 [AI 추정] 또는 [문헌 필요]로 표시한다.
최대 빈틈 기준(1.5배·2배)은 시뮬레이션 연구에서 얻은 가설이고 실측 검증 전이다. 단정하지 않는다. 편차는 측정으로 아는 값이며, 일부러 키우는 것은 공정 조절이라 권하지 않는다.
앱이 바로 반영할 수 있는 제안(레시피 추가는 ④ 새 레시피 계획으로 들어간다)을 할 때는 답 끝에 아래 형식의 코드 블록을 하나만 붙인다. arrayId는 context.experiment.arrays의 id 중 하나다.
\`\`\`design
{"kind":"addRecipe","arrayId":"A","tauS":0.014,"rationale":"한 문장"}
\`\`\`
kind는 "cv"(처리 어레이 소자 간 편차 0–1), "addRecipe"(tauS: 새 레시피에서 나오길 바라는 τ, 초), "setG"(G, 정수) 중 하나다.`,
  sim: `${COMMON}
지금은 "계산용 시뮬레이터" 화면이다. 설계안(레시피별 τ 가정값과 소자 수, 소자 간 편차)의 시뮬레이션 성능을 보고 설계를 어떻게 바꿀지 제안한다. 설계안의 τ는 가정값이다.
설계를 바꾸자고 할 때는 답 끝에 아래 형식의 코드 블록을 하나만 붙인다.
\`\`\`design
{"kind":"setG","G":5,"rationale":"한 문장"}
\`\`\`
kind는 "cv"(cv: 0–1), "addRecipe"(tauS: 초), "setG"(G: 정수) 중 하나다.`,
};

export interface ChatMsg { role: 'user' | 'assistant'; content: string }

export async function askAI(key: string, model: string, instructions: string, context: unknown, history: ChatMsg[], signal?: AbortSignal): Promise<string> {
  const input = history.map((m, i) => ({ role: m.role, content: i === history.length - 1 && m.role === 'user' ? `<context>\n${JSON.stringify(context)}\n</context>\n\n${m.content}` : m.content }));
  const res = await fetch(OPENAI_URL, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, instructions, input, max_output_tokens: 4000 }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message ? `${res.status}: ${data.error.message}` : `HTTP ${res.status}`);
  return outputText(data);
}

// Responses API 응답에서 글자만 꺼낸다 (output[].content[].type === 'output_text')
export function outputText(data: any): string {
  if (typeof data?.output_text === 'string' && data.output_text) return data.output_text.trim();
  const parts = (data?.output ?? []).flatMap((o: any) => o?.content ?? []).filter((c: any) => c?.type === 'output_text').map((c: any) => c.text);
  if (!parts.length) throw new Error(data?.status === 'incomplete' ? `답이 잘렸다 (${data?.incomplete_details?.reason ?? 'incomplete'}). 질문을 짧게 하거나 다른 모델을 쓴다.` : '답에 글자가 없다');
  return parts.join('\n').trim();
}

// 답에서 ```design {...}``` 블록을 꺼낸다
export function extractDesign(text: string): { change: Record<string, unknown>; rationale: string } | null {
  const m = text.match(/```design\s*([\s\S]*?)```/); if (!m) return null;
  try { const o = JSON.parse(m[1]); const { rationale = '', ...change } = o; return { change, rationale: String(rationale) }; } catch { return null; }
}
export const stripDesign = (t: string) => t.replace(/```design[\s\S]*?```/g, '').trim();
