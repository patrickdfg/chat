// 하루 질문 횟수 제한을 끄면 남은 횟수 없이 동작하고, 제한을 켜면 예전처럼 막는지 확인하는 시험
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
const { default: worker } = await import("../src/index.js");

const sse = 'data: {"choices":[{"delta":{"content":"안녕"}}]}\n\ndata: [DONE]\n\n';

// 실제 Durable Object 대신 부른 기록만 남기는 가짜 저장소
function makeEnv(vars = {}, personTakeResult = 0) {
  const calls = [];
  const counter = {
    remaining(name, limit) {
      calls.push(["remaining", name, limit]);
      return limit;
    },
    take(name, limit) {
      calls.push(["take", name, limit]);
      return String(name).startsWith("person:") ? personTakeResult : limit - 1;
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
  const env = {
    ACCESS_CODE: "테스트코드",
    SESSION_SECRET: "a".repeat(40),
    DAILY_PER_PERSON: "0",
    COUNTER: { idFromName: (name) => name, get: () => counter },
    AI: { run: async () => new Response(sse).body },
    ...vars,
  };
  return { env, calls };
}

const ctx = { waitUntil: () => {} };

async function enter(env, code = env.ACCESS_CODE) {
  return worker.fetch(
    new Request("https://test.example/api/enter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    }),
    env,
    ctx,
  );
}

async function cookieOf(env) {
  const response = await enter(env);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  return { response, cookie };
}

function me(env, cookie) {
  return worker.fetch(new Request("https://test.example/api/me", { headers: { cookie } }), env, ctx);
}

function ask(env, cookie, question = "안녕하세요") {
  return worker.fetch(
    new Request("https://test.example/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ messages: [{ role: "user", content: question }] }),
    }),
    env,
    ctx,
  );
}

test("DAILY_PER_PERSON이 0이면 남은 횟수는 null이고 사람별 횟수를 차감하지 않는다", async () => {
  const { env, calls } = makeEnv({ DAILY_PER_PERSON: "0" });

  const { response: entered, cookie } = await cookieOf(env);
  assert.equal(entered.status, 200);
  assert.deepEqual(await entered.json(), { remaining: null });

  const status = await me(env, cookie);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { remaining: null });

  const chatted = await ask(env, cookie);
  assert.equal(chatted.status, 200);
  assert.equal(chatted.headers.get("x-remaining"), null);
  assert.equal(await chatted.text(), "안녕");

  const personCalls = calls.filter(([kind, name]) => kind === "take" && String(name).startsWith("person:"));
  assert.deepEqual(personCalls, []);
});

test("제한이 없어도 입장 코드를 틀린 횟수는 그대로 센다", async () => {
  const { env, calls } = makeEnv({ DAILY_PER_PERSON: "0" });
  const response = await enter(env, "틀린코드");
  assert.equal(response.status, 401);
  const wrongCalls = calls.filter(([kind, name]) => kind === "take" && String(name).startsWith("wrong:"));
  assert.equal(wrongCalls.length, 1);
  assert.equal(wrongCalls[0][2], 50);
});

test("DAILY_PER_PERSON이 1 이상이면 예전처럼 하루 횟수로 막는다", async () => {
  const { env, calls } = makeEnv({ DAILY_PER_PERSON: "10" }, -1);
  const { response: entered, cookie } = await cookieOf(env);
  assert.deepEqual(await entered.json(), { remaining: 10 });

  const status = await me(env, cookie);
  assert.deepEqual(await status.json(), { remaining: 10 });

  const chatted = await ask(env, cookie);
  assert.equal(chatted.status, 429);
  assert.deepEqual(await chatted.json(), {
    error: "오늘 질문을 모두 썼어요. 내일 오전 9시부터 다시 쓸 수 있어요.",
    remaining: 0,
  });
  const personCalls = calls.filter(([kind, name]) => kind === "take" && String(name).startsWith("person:"));
  assert.deepEqual(personCalls, [["take", personCalls[0][1], 10]]);
  // 남은 9번이 되는 경우에는 헤더로 알려준다.
  const ok = makeEnv({ DAILY_PER_PERSON: "10" }, 9);
  const okCookie = (await cookieOf(ok.env)).cookie;
  const answer = await ask(ok.env, okCookie);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("x-remaining"), "9");
  assert.equal(await answer.text(), "안녕");
});
