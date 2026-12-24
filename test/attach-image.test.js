// 첨부한 문서·사진이 AI에게 어떻게 전달되는지, 그림 생성이 어떻게 동작하는지 가짜 AI로 확인하는 시험
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Node에는 없는 Cloudflare 전용 모듈(cloudflare:workers)을 빈 클래스로 바꿔 넣는다.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") {
      return { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: worker, cleanAttachments } = await import("../src/index.js");

const sse = (text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
const FAKE_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function makeEnv({ takeResult = () => 9, ai } = {}) {
  const calls = [];
  const counter = {
    remaining(name, limit) {
      calls.push(["remaining", name, limit]);
      return limit;
    },
    take(name, limit) {
      calls.push(["take", name, limit]);
      return takeResult(name, limit);
    },
    giveBack(name) {
      calls.push(["giveBack", name]);
    },
    takeProvider(id, limit) {
      calls.push(["takeProvider", id, limit]);
      return true;
    },
    restProvider(id) {
      calls.push(["restProvider", id]);
    },
  };
  const aiCalls = [];
  const env = {
    ACCESS_CODE: "테스트코드",
    SESSION_SECRET: "a".repeat(40),
    DAILY_PER_PERSON: "0",
    COUNTER: { idFromName: (name) => name, get: () => counter },
    AI: {
      run: async (model, input) => {
        aiCalls.push({ model, input });
        if (ai) return ai(model, input);
        if (model.includes("flux")) return { image: FAKE_PNG };
        return new Response(sse("안녕")).body;
      },
    },
  };
  return { env, calls, aiCalls };
}

const ctx = { waitUntil: () => {} };

async function login(env) {
  const response = await worker.fetch(
    new Request("https://test.example/api/enter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: env.ACCESS_CODE }),
    }),
    env,
    ctx,
  );
  return response.headers.get("set-cookie").split(";")[0];
}

const post = (env, cookie, path, body) =>
  worker.fetch(
    new Request(`https://test.example${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    }),
    env,
    ctx,
  );

test("첨부 검사: 사진 주소 형식, 개수, 문서 길이를 지킨다", () => {
  assert.deepEqual(cleanAttachments(undefined), []);
  assert.equal(cleanAttachments([{ type: "image", name: "a.jpg", dataUrl: "javascript:alert(1)" }]), null);
  assert.equal(cleanAttachments(Array.from({ length: 4 }, () => ({ type: "text", name: "a", text: "x" }))), null);
  const long = cleanAttachments([{ type: "text", name: "긴문서.txt", text: "가".repeat(15000) }]);
  assert.equal(long[0].text.length, 10000);
  assert.deepEqual(cleanAttachments([{ type: "image", name: "a.jpg", dataUrl: "data:image/jpeg;base64,AAAA" }]), [
    { type: "image", name: "a.jpg", dataUrl: "data:image/jpeg;base64,AAAA" },
  ]);
});

test("첨부한 문서 내용은 질문 뒤에 붙어 글자 AI로 전달된다", async () => {
  const { env, aiCalls } = makeEnv();
  const cookie = await login(env);
  const response = await post(env, cookie, "/api/chat", {
    messages: [{ role: "user", content: "예배 시간이 언제야?" }],
    attachments: [{ type: "text", name: "예배안내.txt", text: "주일예배는 오전 11시입니다." }],
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "안녕");
  assert.equal(aiCalls.length, 1);
  assert.equal(aiCalls[0].model, "@cf/google/gemma-4-26b-a4b-it");
  const user = aiCalls[0].input.messages.at(-1);
  assert.equal(user.role, "user");
  assert.match(user.content, /예배 시간이 언제야\?/);
  assert.match(user.content, /\[첨부 파일: 예배안내\.txt\]\n주일예배는 오전 11시입니다\./);
});

test("사진이 붙은 질문은 사진 부분을 갖춘 형식으로 AI에게 전달된다", async () => {
  const { env, aiCalls } = makeEnv();
  const cookie = await login(env);
  const dataUrl = "data:image/jpeg;base64,AAAA";
  const response = await post(env, cookie, "/api/chat", {
    messages: [{ role: "user", content: "이 사진에 뭐가 있어?" }],
    attachments: [{ type: "image", name: "사진.jpg", dataUrl }],
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "안녕");
  assert.equal(aiCalls.length, 1);
  assert.equal(aiCalls[0].model, "@cf/google/gemma-4-26b-a4b-it");
  assert.deepEqual(aiCalls[0].input.messages.at(-1), {
    role: "user",
    content: [
      { type: "text", text: "이 사진에 뭐가 있어?" },
      { type: "image_url", image_url: { url: dataUrl } },
    ],
  });
});

test("잘못된 첨부는 받지 않는다", async () => {
  const { env } = makeEnv();
  const cookie = await login(env);
  const response = await post(env, cookie, "/api/chat", {
    messages: [{ role: "user", content: "봐 줘" }],
    attachments: [{ type: "image", name: "a.jpg", dataUrl: "data:text/html;base64,AAAA" }],
  });
  assert.equal(response.status, 400);
});

test("그림 생성: 한국어 요청을 영어 프롬프트로 바꿔 flux로 그리고 하루 횟수를 센다", async () => {
  const { env, calls, aiCalls } = makeEnv({
    ai: (model) => (model.includes("flux") ? { image: FAKE_PNG } : new Response(sse("a watercolor forest path in autumn")).body),
  });
  const cookie = await login(env);
  const response = await post(env, cookie, "/api/image", { prompt: "가을 숲길 수채화" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    image: `data:image/png;base64,${FAKE_PNG}`,
    prompt: "a watercolor forest path in autumn",
  });
  assert.deepEqual(calls.find(([kind, name]) => kind === "take" && name === "ai:cf-image"), ["take", "ai:cf-image", 40]);
  assert.equal(aiCalls[0].input.messages.at(-1).content, "가을 숲길 수채화");
  assert.equal(aiCalls[1].model, "@cf/black-forest-labs/flux-1-schnell");
  assert.equal(aiCalls[1].input.prompt, "a watercolor forest path in autumn");
});

test("그림은 하루 상한을 넘으면 만들지 않고, 실패하면 횟수를 돌려준다", async () => {
  const full = makeEnv({ takeResult: (name) => (name === "ai:cf-image" ? -1 : 9) });
  const cookie = await login(full.env);
  const blocked = await post(full.env, cookie, "/api/image", { prompt: "고양이" });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /오늘 그림은 다 만들었어요/);

  const broken = makeEnv({
    ai: (model) => {
      if (model.includes("flux")) throw new Error("boom");
      return new Response(sse("a cat")).body;
    },
  });
  const cookie2 = await login(broken.env);
  const failed = await post(broken.env, cookie2, "/api/image", { prompt: "고양이" });
  assert.equal(failed.status, 503);
  assert.deepEqual(broken.calls.find(([kind, name]) => kind === "giveBack" && name === "ai:cf-image"), ["giveBack", "ai:cf-image"]);
});

test("그림 설명이 비었거나 너무 길면 받지 않는다", async () => {
  const { env } = makeEnv();
  const cookie = await login(env);
  assert.equal((await post(env, cookie, "/api/image", { prompt: "  " })).status, 400);
  assert.equal((await post(env, cookie, "/api/image", { prompt: "가".repeat(501) })).status, 400);
});
