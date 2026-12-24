// 화면 동작. 입장, 질문 보내기, 답을 한 글자씩 보여 주기.
const $ = (id) => document.getElementById(id);
let messages = [];
let running = null;

function showRemaining(count) {
  // 횟수 제한이 없으면 남은 횟수 안내를 지우고 109 안내만 남긴다.
  if (count === null || count === undefined || count === "") {
    $("remaining").textContent = "";
    return;
  }
  $("remaining").textContent = `오늘 ${count}번 더 물어볼 수 있어요.`;
}

function showEnter() {
  $("room").hidden = true;
  $("enter").hidden = false;
  $("code").focus();
}

function showRoom(remaining) {
  $("enter").hidden = true;
  $("room").hidden = false;
  showRemaining(remaining);
}

function addMessage(role, text) {
  const element = document.createElement("div");
  element.className = `message ${role}`;
  element.textContent = text;
  $("messages").append(element);
  $("log").scrollTop = $("log").scrollHeight;
  return element;
}

async function ask(question) {
  const run = (running = new AbortController());
  $("send").disabled = true;
  $("status").textContent = "";
  $("welcome").hidden = true;
  $("question").value = "";
  const mine = addMessage("user", question);
  const reply = addMessage("assistant", "답을 쓰고 있어요");
  reply.classList.add("waiting");
  let answer = "";

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [...messages, { role: "user", content: question }] }),
      signal: run.signal,
    });
    if (!response.ok) {
      const data = await response.json();
      if (data.remaining !== undefined) showRemaining(data.remaining);
      if (response.status === 401) showEnter();
      throw new Error(data.error);
    }
    showRemaining(response.headers.get("x-remaining"));

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      answer += value;
      const log = $("log");
      const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
      reply.classList.remove("waiting");
      reply.textContent = answer.replaceAll("**", "");
      if (atBottom) log.scrollTop = log.scrollHeight;
    }
    const by = document.createElement("small");
    by.textContent = `${response.headers.get("x-ai-name")}의 답변`;
    reply.append(by);
    messages.push({ role: "user", content: question }, { role: "assistant", content: answer });
    $("announce").textContent = answer;
  } catch (error) {
    if (run.signal.aborted) return;
    if (answer) {
      $("status").textContent = "답변이 중간에 끊겼어요. 다시 물어봐 주세요.";
    } else {
      mine.remove();
      reply.remove();
      $("welcome").hidden = messages.length > 0;
      $("question").value = question;
      $("status").textContent =
        error instanceof TypeError ? "인터넷 연결을 확인하고 다시 보내 주세요." : error.message;
    }
  } finally {
    if (running === run) {
      running = null;
      $("send").disabled = false;
    }
  }
}

$("enter-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("enter-error").textContent = "";
  try {
    const response = await fetch("/api/enter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: $("code").value }),
    });
    const data = await response.json();
    if (!response.ok) {
      $("enter-error").textContent = data.error;
      return;
    }
    $("code").value = "";
    showRoom(data.remaining);
    $("question").focus();
  } catch {
    $("enter-error").textContent = "인터넷 연결을 확인하고 다시 눌러 주세요.";
  }
});

$("ask").addEventListener("submit", (event) => {
  event.preventDefault();
  const question = $("question").value.trim();
  if (question && !running) ask(question);
});

// 컴퓨터에서는 Enter로 보내고, 폰에서는 줄바꿈이 되게 둔다. 한글 조합 중에는 보내지 않는다.
$("question").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  if (matchMedia("(pointer: coarse)").matches) return;
  event.preventDefault();
  $("ask").requestSubmit();
});

for (const button of document.querySelectorAll(".starters button")) {
  button.addEventListener("click", () => {
    if (!running) ask(button.textContent);
  });
}

$("reset").addEventListener("click", () => {
  running?.abort();
  messages = [];
  $("messages").replaceChildren();
  $("status").textContent = "";
  $("welcome").hidden = false;
  $("question").focus();
});

const me = await fetch("/api/me").catch(() => null);
if (me?.ok) showRoom((await me.json()).remaining);
else showEnter();
