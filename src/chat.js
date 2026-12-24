// AI 회사를 차례로 불러 보고 처음 성공한 답을 글자 조각으로 흘려보내는 부분
import { PROVIDERS } from "./providers.js";

const MAX_ANSWER_TOKENS = 800;
const FIRST_WORD_TIMEOUT = 15000;

// SSE 응답에서 글자 조각만 꺼낸다.
export async function* readText(stream) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? "\n" : value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "" || data === "[DONE]") continue;
        const json = JSON.parse(data);
        if (json.error) throw new Error("AI 응답 오류");
        const text = json.choices?.[0]?.delta?.content ?? json.response;
        if (text) yield text;
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function openStream(provider, messages, env, signal) {
  if (provider.id === "cloudflare") {
    return env.AI.run(provider.model, {
      messages,
      stream: true,
      max_completion_tokens: MAX_ANSWER_TOKENS,
    });
  }
  const response = await fetch(provider.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env[provider.keyName]}`,
    },
    body: JSON.stringify({
      model: provider.model,
      messages,
      stream: true,
      [provider.tokenField ?? "max_completion_tokens"]: MAX_ANSWER_TOKENS,
      ...provider.extra,
    }),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  return response.body;
}

// 첫 글자가 나온 회사를 고른다. 모두 실패하면 null.
export async function firstWorking(messages, env, counter, providers = PROVIDERS) {
  for (const provider of providers) {
    if (provider.keyName && !env[provider.keyName]) continue;
    if (!(await counter.takeProvider(provider.id, provider.dailyLimit))) continue;

    const abort = new AbortController();
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new Error("시간 초과"));
        }, provider.firstWordTimeout ?? FIRST_WORD_TIMEOUT);
      });
      const start = async () => {
        const parts = readText(await openStream(provider, messages, env, abort.signal));
        const first = await parts.next();
        if (first.done) throw new Error("빈 답변");
        return { provider, first: first.value, rest: parts };
      };
      return await Promise.race([start(), timeout]);
    } catch (error) {
      // 대화 내용은 남기지 않고 어느 회사가 왜 실패했는지만 기록한다.
      console.warn(`${provider.id} 실패: ${error.message.slice(0, 100)}`);
      await counter.restProvider(provider.id);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
