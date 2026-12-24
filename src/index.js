// 챗봇 서버의 시작점. 입장, 상태 확인, 대화 세 가지 주소를 처리한다.
import { firstWorking } from "./chat.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { createCookie, hiddenIp, readSession, sameText } from "./session.js";

export { Counter } from "./counter.js";

const MAX_QUESTION = 1000;
const MAX_HISTORY = 6;
const MAX_HISTORY_TEXT = 400;
// 교회 와이파이는 여러 사람이 한 IP를 쓰므로 넉넉하게 둔다.
const WRONG_CODE_PER_IP = 50;

// 0이거나 값이 없으면 1인당 하루 질문 횟수를 제한하지 않는다.
const dailyLimitOf = (env) => Number(env.DAILY_PER_PERSON) || 0;

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

// 브라우저가 보낸 대화를 검사하고 최근 것만 남긴다. 잘못됐으면 null.
export function cleanMessages(input) {
  if (!Array.isArray(input) || input.length === 0) return null;
  const valid = input.every(
    (m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim(),
  );
  const question = input.at(-1);
  if (!valid || question.role !== "user" || question.content.length > MAX_QUESTION) return null;
  const history = input.slice(0, -1).slice(-MAX_HISTORY);
  return [
    ...history.map((m) => ({ role: m.role, content: m.content.slice(0, MAX_HISTORY_TEXT) })),
    { role: "user", content: question.content },
  ];
}

async function enter(request, env, counter) {
  const ip = `wrong:${await hiddenIp(request, env)}`;
  if ((await counter.remaining(ip, WRONG_CODE_PER_IP)) === 0) {
    return json({ error: "입장 코드를 너무 많이 틀렸어요. 내일 다시 시도해 주세요." }, 429);
  }
  const { code } = await request.json().catch(() => ({}));
  if (typeof code !== "string" || !code.trim() || !(await sameText(code.trim(), env.ACCESS_CODE, env))) {
    await counter.take(ip, WRONG_CODE_PER_IP);
    return json({ error: "입장 코드가 맞지 않아요. 교회에서 받은 코드를 다시 확인해 주세요." }, 401);
  }
  const dailyLimit = dailyLimitOf(env);
  const remaining = dailyLimit > 0 ? dailyLimit : null;
  return json({ remaining }, 200, { "set-cookie": await createCookie(env) });
}

async function chat(request, env, ctx, counter, person) {
  const body = await request.json().catch(() => null);
  const messages = cleanMessages(body?.messages);
  if (!messages) return json({ error: `질문은 ${MAX_QUESTION}자까지 보낼 수 있어요.` }, 400);

  const dailyLimit = dailyLimitOf(env);
  let remaining = null;
  if (dailyLimit > 0) {
    remaining = await counter.take(person, dailyLimit);
    if (remaining < 0) {
      return json({ error: "오늘 질문을 모두 썼어요. 내일 오전 9시부터 다시 쓸 수 있어요.", remaining: 0 }, 429);
    }
  }

  const answer = await firstWorking([{ role: "system", content: SYSTEM_PROMPT }, ...messages], env, counter);
  if (!answer) {
    if (dailyLimit > 0) await counter.giveBack(person);
    return json(
      { error: "지금은 쓸 수 있는 무료 AI가 없어요. 잠시 뒤에 다시 보내 주세요.", remaining: remaining === null ? null : remaining + 1 },
      503,
    );
  }

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = async () => {
    try {
      await writer.write(encoder.encode(answer.first));
      for await (const text of answer.rest) await writer.write(encoder.encode(text));
      await writer.close();
    } catch (error) {
      console.warn(`${answer.provider.id} 중간에 끊김: ${error?.message}`);
      await writer.abort(error).catch(() => {});
    }
  };
  ctx.waitUntil(send());
  const headers = {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-ai-name": answer.provider.name,
  };
  if (remaining !== null) headers["x-remaining"] = String(remaining);
  return new Response(readable, { headers });
}

export default {
  async fetch(request, env, ctx) {
    if (!env.ACCESS_CODE || !env.SESSION_SECRET) {
      return json({ error: "아직 준비 중이에요. 관리자가 비밀값 설정을 마쳐야 해요." }, 503);
    }
    const route = `${request.method} ${new URL(request.url).pathname}`;
    const counter = env.COUNTER.get(env.COUNTER.idFromName("all"));

    if (route === "POST /api/enter") return enter(request, env, counter);

    const id = await readSession(request, env);
    if (!id) return json({ error: "입장 코드를 입력해 주세요." }, 401);
    const person = `person:${id}`;

    if (route === "GET /api/me") {
      const dailyLimit = dailyLimitOf(env);
      return json({ remaining: dailyLimit > 0 ? await counter.remaining(person, dailyLimit) : null });
    }
    if (route === "POST /api/chat") return chat(request, env, ctx, counter, person);
    return json({ error: "없는 주소예요." }, 404);
  },
};
