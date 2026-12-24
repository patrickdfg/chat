// AI 자동 전환과 답변 해석이 맞는지 가짜 AI 서버로 확인하는 시험
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { firstWorking } from "../src/chat.js";

const sse = (...parts) =>
  parts.map((p) => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`).join("") + "data: [DONE]\n\n";
let server, base;
before(async () => {
  server = createServer((req, res) => {
    if (req.url === "/limit") return res.writeHead(429).end();
    if (req.url === "/empty") return res.end("data: [DONE]\n\n");
    if (req.url === "/error") return res.end('data: {"error":{"message":"x"}}\n\n');
    const body = Buffer.from(sse("안녕", "하세요"));
    res.write(body.subarray(0, 45)); // 한글과 JSON 중간에서 끊어 보낸다.
    setTimeout(() => res.end(body.subarray(45)), 20);
  }).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const provider = (id, more = {}) => ({ id, name: id, url: `${base}/${id}`, keyName: "KEY", model: "m", dailyLimit: 5, ...more });
const fakeCounter = (full = []) => ({ rested: [], takeProvider: (id) => !full.includes(id), restProvider(id) { this.rested.push(id); } });
const collect = async (r) => { let t = r.first; for await (const p of r.rest) t += p; return t; };

test("한도, 빈 답, 오류를 건너뛰고 다음 AI가 답한다", async () => {
  const counter = fakeCounter();
  const list = ["limit", "empty", "error", "ok"].map((id) => provider(id));
  const result = await firstWorking([], { KEY: "k" }, counter, list);
  assert.equal(result.provider.id, "ok");
  assert.equal(await collect(result), "안녕하세요");
  assert.deepEqual(counter.rested, ["limit", "empty", "error"]);
});
test("키가 없거나 하루 한도를 채운 AI는 부르지 않는다", async () => {
  const list = [provider("limit", { keyName: "NONE" }), provider("error"), provider("ok")];
  const counter = fakeCounter(["error"]);
  assert.equal((await firstWorking([], { KEY: "k" }, counter, list)).provider.id, "ok");
  assert.deepEqual(counter.rested, []);
});
test("모두 실패하면 null", async () => {
  assert.equal(await firstWorking([], { KEY: "k" }, fakeCounter(), [provider("limit")]), null);
});
test("Cloudflare의 옛 형식 답변도 읽는다", async () => {
  const env = { AI: { run: async () => new Response('data: {"response":"네"}\n\ndata: [DONE]\n\n').body } };
  const result = await firstWorking([], env, fakeCounter(), [{ id: "cloudflare", model: "m", dailyLimit: 1 }]);
  assert.equal(await collect(result), "네");
});
