// 챗봇 서버의 시작점. 입장, 상태 확인, 대화, 그림 생성 네 가지 주소를 처리한다.
import { firstWorking } from "./chat.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { createCookie, hiddenIp, readSession, sameText } from "./session.js";
import { VISION_PROVIDERS } from "./providers.js";

export { Counter } from "./counter.js";

const MAX_QUESTION = 1000;
const MAX_HISTORY = 6;
const MAX_HISTORY_TEXT = 400;
// 교회 와이파이는 여러 사람이 한 IP를 쓰므로 넉넉하게 둔다.
const WRONG_CODE_PER_IP = 50;

// 첨부는 한 번에 3개까지. 문서는 하나에 1만 자, 모두 합쳐 1만 2천 자까지만 넣는다.
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_TEXT = 10000;
const MAX_ATTACHMENT_TOTAL = 12000;
// 사진은 브라우저에서 1024px JPEG로 줄여 보내므로 이보다 작다.
const MAX_IMAGE_DATA = 3000000;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

// 그림 생성은 무료 10,000뉴런 안에서 하루 40번까지 만든다.
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const IMAGE_DAILY_LIMIT = 40;
const MAX_IMAGE_PROMPT = 500;
const IMAGE_PROMPT_SYSTEM = `너는 그림 생성 AI의 프롬프트 번역기다. 사용자가 한국어로 쓴 그림 요청을 그림 생성 AI(FLUX)에 넣을 짧은 영어 묘사문으로 바꾼다.
- 화면에 글자가 들어가지 않는 그림으로 묘사한다.
- 분위기, 빛, 색감, 구도, 화풍을 자연스럽게 덧붙여 아름다운 그림이 나오게 한다.
- 설명, 따옴표, 목록 없이 영어 프롬프트 한 문장만 답한다.`;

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

// 브라우저가 보낸 첨부를 검사한다. 잘못됐으면 null.
export function cleanAttachments(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > MAX_ATTACHMENTS) return null;
  const list = [];
  let total = 0;
  for (const item of input) {
    const name = typeof item?.name === "string" ? item.name.trim().slice(0, 80) || "첨부" : "첨부";
    if (item?.type === "image") {
      if (typeof item.dataUrl !== "string" || item.dataUrl.length > MAX_IMAGE_DATA || !IMAGE_DATA_URL.test(item.dataUrl)) {
        return null;
      }
      list.push({ type: "image", name, dataUrl: item.dataUrl });
    } else if (item?.type === "text") {
      if (typeof item.text !== "string" || !item.text.trim()) return null;
      const room = Math.max(0, MAX_ATTACHMENT_TOTAL - total);
      const text = item.text.slice(0, Math.min(MAX_ATTACHMENT_TEXT, room));
      if (!text) return null;
      total += text.length;
      list.push({ type: "text", name, text });
    } else {
      return null;
    }
  }
  return list;
}

// 첨부한 문서 내용은 질문 뒤에 붙여 보낸다.
function withDocuments(messages, attachments) {
  const docs = attachments
    .filter((a) => a.type === "text")
    .map((a) => `[첨부 파일: ${a.name}]\n${a.text}`)
    .join("\n\n");
  if (!docs) return messages;
  const question = messages.at(-1);
  return [
    ...messages.slice(0, -1),
    { role: "user", content: `${question.content}\n\n아래는 질문에 첨부한 파일의 내용이다. 참고해서 답해 줘.\n\n${docs}` },
  ];
}

// 사진이 붙은 질문은 글자 부분과 사진 부분을 나눠 마지막 질문에 담는다.
function withImages(messages, attachments) {
  const question = messages.at(-1);
  const parts = [{ type: "text", text: question.content }];
  for (const item of attachments) {
    if (item.type === "image") parts.push({ type: "image_url", image_url: { url: item.dataUrl } });
  }
  return [...messages.slice(0, -1), { role: "user", content: parts }];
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
  const attachments = cleanAttachments(body?.attachments);
  if (!attachments) return json({ error: "첨부한 파일을 받을 수 없어요. 파일을 다시 골라 주세요." }, 400);

  const dailyLimit = dailyLimitOf(env);
  let remaining = null;
  if (dailyLimit > 0) {
    remaining = await counter.take(person, dailyLimit);
    if (remaining < 0) {
      return json({ error: "오늘 질문을 모두 썼어요. 내일 오전 9시부터 다시 쓸 수 있어요.", remaining: 0 }, 429);
    }
  }

  const hasImage = attachments.some((a) => a.type === "image");
  const questionMessages = withDocuments(messages, attachments);
  const prompt = [{ role: "system", content: SYSTEM_PROMPT }];
  const answer = hasImage
    ? await firstWorking([...prompt, ...withImages(questionMessages, attachments)], env, counter, VISION_PROVIDERS)
    : await firstWorking([...prompt, ...questionMessages], env, counter);
  if (!answer) {
    if (dailyLimit > 0) await counter.giveBack(person);
    return json(
      {
        error: hasImage
          ? "지금은 사진을 읽을 수 있는 무료 AI가 없어요. 잠시 뒤에 다시 보내 주세요."
          : "지금은 쓸 수 있는 무료 AI가 없어요. 잠시 뒤에 다시 보내 주세요.",
        remaining: remaining === null ? null : remaining + 1,
      },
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

async function readAll(answer) {
  let text = answer.first;
  for await (const part of answer.rest) text += part;
  return text;
}

const base64Of = (bytes) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const mimeOf = (base64) => {
  if (base64.startsWith("iVBOR")) return "image/png";
  if (base64.startsWith("UklGR")) return "image/webp";
  if (base64.startsWith("/9j/")) return "image/jpeg";
  return "image/png";
};

async function image(request, env, counter) {
  const body = await request.json().catch(() => null);
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return json({ error: "그리고 싶은 그림을 설명해 주세요." }, 400);
  if (prompt.length > MAX_IMAGE_PROMPT) return json({ error: `그림 설명은 ${MAX_IMAGE_PROMPT}자까지 쓸 수 있어요.` }, 400);

  const left = await counter.take("ai:cf-image", IMAGE_DAILY_LIMIT);
  if (left < 0) {
    return json({ error: "오늘 그림은 다 만들었어요. 내일 오전 9시부터 다시 만들 수 있어요." }, 429);
  }

  try {
    // 한국어 요청은 짧은 영어 그림 프롬프트로 바꾼다.
    const translation = await firstWorking(
      [
        { role: "system", content: IMAGE_PROMPT_SYSTEM },
        { role: "user", content: prompt },
      ],
      env,
      counter,
    );
    const english = translation
      ? (await readAll(translation)).replace(/^["'\s]+|["'\s]+$/g, "").replace(/\s+/g, " ").slice(0, 600) || prompt
      : prompt;

    const result = await env.AI.run(IMAGE_MODEL, { prompt: english, steps: 4 });
    let base64 = typeof result === "string" ? result : result?.image;
    if (base64 instanceof ArrayBuffer) base64 = base64Of(new Uint8Array(base64));
    else if (base64 instanceof Uint8Array) base64 = base64Of(base64);
    if (typeof base64 !== "string" || !base64) throw new Error("빈 그림");
    return json({ image: `data:${mimeOf(base64)};base64,${base64}`, prompt: english });
  } catch (error) {
    await counter.giveBack("ai:cf-image");
    console.warn(`그림 생성 실패: ${String(error?.message).slice(0, 100)}`);
    return json({ error: "지금은 그림을 만들 수 없어요. 잠시 뒤에 다시 시도해 주세요." }, 503);
  }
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
    if (route === "POST /api/image") return image(request, env, counter);
    return json({ error: "없는 주소예요." }, 404);
  },
};
