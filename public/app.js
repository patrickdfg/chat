// 화면 동작. 입장, 사진·문서 첨부, 질문 보내기, 그림 그리기, 답을 한 글자씩 보여 주기.
const $ = (id) => document.getElementById(id);
let messages = [];
let running = null;
let attachments = []; // { type: "image", name, dataUrl } 또는 { type: "text", name, text }
let imageMode = false; // 그림 만들기 모드

const MAX_ATTACHMENTS = 3;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_CHARS = 10000;
const MAX_IMAGE_SIDE = 1024;
const PHOTO_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
const TEXT_EXT = ["txt", "md", "csv", "json"];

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

// ── 첨부 파일 읽기 ──────────────────────────────────────────────

// 글로 된 파일 내용을 정리하고 너무 길면 앞부분만 남긴다.
function clipText(raw) {
  const clean = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (clean.length <= MAX_TEXT_CHARS) return { text: clean, cut: false };
  return { text: clean.slice(0, MAX_TEXT_CHARS), cut: true };
}

const decodeXml = (text) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

// XML에서 태그를 걷어내고 문단 끝을 줄바꿈으로 바꿔 글자만 꺼낸다.
function xmlToText(xml, breaks = /<\/(?:w:p|a:p|hp:p)>/g) {
  return decodeXml(
    xml
      .replace(breaks, "\n")
      .replace(/<(?:w|a|hp):br\/>/g, "\n")
      .replace(/<(?:w|a|hp):tab\/>/g, "\t")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

let fflatePromise;
async function unzipEntries(buffer, pattern) {
  fflatePromise ??= import("/vendor/fflate.js");
  const { unzipSync } = await fflatePromise;
  const files = unzipSync(new Uint8Array(buffer), { filter: (file) => pattern.test(file.name) });
  const decoder = new TextDecoder("utf-8");
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, decoder.decode(bytes)]));
}

const slideNumber = (name) => Number(name.match(/(\d+)\.xml$/)?.[1] ?? 0);
const sortByNumber = (names) => [...names].sort((a, b) => slideNumber(a) - slideNumber(b));

async function readDocx(buffer) {
  const files = await unzipEntries(buffer, /^word\/(document|footnotes|endnotes)\.xml$/);
  return ["word/document.xml", "word/footnotes.xml", "word/endnotes.xml"]
    .filter((name) => files[name])
    .map((name) => xmlToText(files[name]))
    .join("\n\n");
}

async function readPptx(buffer) {
  const files = await unzipEntries(buffer, /^ppt\/slides\/slide\d+\.xml$/);
  return sortByNumber(Object.keys(files))
    .map((name) => `[${slideNumber(name)}장]\n${xmlToText(files[name], /<\/a:p>/g)}`)
    .join("\n\n");
}

async function readHwpx(buffer) {
  const files = await unzipEntries(buffer, /^Contents\/section\d+\.xml$/);
  return sortByNumber(Object.keys(files))
    .map((name) => xmlToText(files[name], /<\/hp:p>/g))
    .join("\n\n");
}

const columnIndex = (letters) => {
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
};

async function readXlsx(buffer) {
  const files = await unzipEntries(buffer, /^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/);
  const shared = [];
  for (const match of (files["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(xmlToText(match[1], /$^/));
  }
  const sheets = Object.keys(files)
    .filter((name) => name.startsWith("xl/worksheets/"))
    .sort((a, b) => slideNumber(a) - slideNumber(b));
  const parts = [];
  for (const [sheetIndex, name] of sheets.entries()) {
    const lines = [];
    for (const row of files[name].matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const cell of row[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cell[1];
        const inner = cell[2] ?? "";
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
        let value = "";
        if (type === "s") value = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1])] ?? "";
        else if (type === "inlineStr") value = xmlToText(inner, /$^/);
        else value = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "");
        const letters = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
        cells[letters ? columnIndex(letters) : cells.length] = value;
      }
      const line = Array.from(cells, (value) => value ?? "").join("\t").trimEnd();
      if (line.trim()) lines.push(line);
    }
    if (lines.length) parts.push(`[시트 ${sheetIndex + 1}]\n${lines.join("\n")}`);
  }
  return parts.join("\n\n");
}

let pdfjsPromise;
async function readPdf(buffer) {
  pdfjsPromise ??= import("/vendor/pdf.min.mjs").then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
    return lib;
  });
  const pdfjs = await pdfjsPromise;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  try {
    const parts = [];
    let total = 0;
    for (let pageNumber = 1; pageNumber <= doc.numPages && total < MAX_TEXT_CHARS; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : " "))
        .join("")
        .replace(/[ \t]+\n/g, "\n")
        .trim();
      if (text) {
        parts.push(text);
        total += text.length;
      }
    }
    return parts.join("\n\n");
  } finally {
    await doc.destroy().catch(() => {});
  }
}

// 사진은 긴 변이 1024px이 되게 줄여 JPEG로 바꾼다. 전송 용량을 아끼기 위해서다.
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; // 투명한 부분이 JPEG에서 검게 나오지 않게 한다.
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const OFFICE_READERS = { docx: readDocx, pptx: readPptx, hwpx: readHwpx, xlsx: readXlsx };

function pushText(name, raw) {
  const { text, cut } = clipText(raw);
  if (!text) {
    $("status").textContent = `"${name}"에서 글자를 찾지 못했어요. 사진으로 올리면 AI가 볼 수 있어요.`;
    return;
  }
  attachments.push({ type: "text", name, text });
  if (cut) $("status").textContent = `"${name}" 내용이 길어 앞부분 ${MAX_TEXT_CHARS.toLocaleString()}자만 넣었어요.`;
}

async function addFiles(files) {
  $("status").textContent = "";
  for (const file of files) {
    if (attachments.length >= MAX_ATTACHMENTS) {
      $("status").textContent = `한 번에 ${MAX_ATTACHMENTS}개까지 붙일 수 있어요.`;
      break;
    }
    if (file.size > MAX_FILE_BYTES) {
      $("status").textContent = `"${file.name}" 파일이 너무 커요. 20MB 이하만 올릴 수 있어요.`;
      continue;
    }
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    try {
      if (file.type.startsWith("image/") || PHOTO_EXT.includes(ext)) {
        const dataUrl = await shrinkImage(file);
        attachments.push({ type: "image", name: file.name, dataUrl });
      } else if (TEXT_EXT.includes(ext)) {
        pushText(file.name, await file.text());
      } else if (ext === "pdf") {
        pushText(file.name, await readPdf(await file.arrayBuffer()));
      } else if (OFFICE_READERS[ext]) {
        pushText(file.name, await OFFICE_READERS[ext](await file.arrayBuffer()));
      } else if (ext === "hwp") {
        $("status").textContent = ".hwp는 .hwpx나 PDF로 저장해서 올려 주세요.";
      } else if (["xls", "doc", "ppt"].includes(ext)) {
        $("status").textContent = `.${ext} 옛 형식은 읽을 수 없어요. .${ext}x로 저장해서 올려 주세요.`;
      } else {
        $("status").textContent = "이 파일은 읽을 수 없어요. 사진, PDF, .docx·.hwpx·.pptx·.xlsx, .txt를 올려 주세요.";
      }
    } catch (error) {
      console.warn(error);
      $("status").textContent = `"${file.name}" 파일을 읽지 못했어요. 다른 형식으로 저장해서 올려 주세요.`;
    }
  }
  renderAttachments();
}

// ── 첨부 칩과 + 메뉴 ────────────────────────────────────────────

function chipButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.textContent = "×";
  button.addEventListener("click", onClick);
  return button;
}

function renderAttachments() {
  const box = $("attachments");
  box.replaceChildren();
  attachments.forEach((item, index) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    if (item.type === "image") {
      const thumb = document.createElement("img");
      thumb.src = item.dataUrl;
      thumb.alt = "";
      chip.append(thumb);
    }
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = `${item.name} · ${item.type === "image" ? "사진" : `${item.text.length.toLocaleString()}자`}`;
    chip.append(label, chipButton(`${item.name} 빼기`, () => {
      attachments.splice(index, 1);
      renderAttachments();
    }));
    box.append(chip);
  });
  if (imageMode) {
    const chip = document.createElement("span");
    chip.className = "chip mode";
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = "그림 만들기";
    chip.append(label, chipButton("그림 만들기 끄기", () => setImageMode(false)));
    box.append(chip);
  }
  box.hidden = attachments.length === 0 && !imageMode;
}

function updatePlaceholder() {
  $("question").placeholder = imageMode ? "그리고 싶은 그림을 설명해 주세요" : "무엇이든 물어보세요";
}

function setImageMode(on) {
  imageMode = on;
  if (on) attachments = [];
  updatePlaceholder();
  renderAttachments();
  $("question").focus();
}

function closeMenu() {
  $("plus-menu").hidden = true;
  $("plus").setAttribute("aria-expanded", "false");
}

$("plus").addEventListener("click", () => {
  const opening = $("plus-menu").hidden;
  $("plus-menu").hidden = !opening;
  $("plus").setAttribute("aria-expanded", String(opening));
});
$("pick-file").addEventListener("click", () => {
  closeMenu();
  if (imageMode) setImageMode(false);
  $("files").click();
});
$("pick-image").addEventListener("click", () => {
  closeMenu();
  setImageMode(true);
});
$("files").addEventListener("change", async () => {
  const files = [...$("files").files];
  $("files").value = "";
  await addFiles(files);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".plus-wrap")) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu();
});

// ── 질문 보내기와 그림 만들기 ───────────────────────────────────

async function ask(question) {
  const run = (running = new AbortController());
  const sent = attachments;
  attachments = [];
  renderAttachments();
  $("send").disabled = true;
  $("status").textContent = "";
  $("welcome").hidden = true;
  $("question").value = "";
  const attached = sent.length ? `\n첨부: ${sent.map((item) => item.name).join(", ")}` : "";
  const mine = addMessage("user", question + attached);
  const reply = addMessage("assistant", "답을 쓰고 있어요");
  reply.classList.add("waiting");
  let answer = "";

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [...messages, { role: "user", content: question }], attachments: sent }),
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
      attachments = sent;
      renderAttachments();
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

async function draw(prompt) {
  const run = (running = new AbortController());
  $("send").disabled = true;
  $("status").textContent = "";
  $("welcome").hidden = true;
  $("question").value = "";
  const mine = addMessage("user", `그림: ${prompt}`);
  const reply = addMessage("assistant", "그림을 그리고 있어요");
  reply.classList.add("waiting");

  try {
    const response = await fetch("/api/image", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt }),
      signal: run.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) showEnter();
      throw new Error(data.error || "그림을 만들지 못했어요.");
    }
    reply.classList.remove("waiting");
    reply.replaceChildren();
    const image = document.createElement("img");
    image.className = "generated";
    image.src = data.image;
    image.alt = `"${prompt}" 그림`;
    const save = document.createElement("a");
    save.className = "save";
    save.href = data.image;
    save.download = `그림.${data.image.startsWith("data:image/jpeg") ? "jpg" : data.image.startsWith("data:image/webp") ? "webp" : "png"}`;
    save.textContent = "저장";
    const by = document.createElement("small");
    by.textContent = "AI가 그린 그림 · 저장을 눌러 내려받을 수 있어요";
    reply.append(image, save, by);
    $("log").scrollTop = $("log").scrollHeight;
    messages.push({ role: "user", content: `그림: ${prompt}` }, { role: "assistant", content: `"${prompt}" 그림을 그렸어요.` });
    $("announce").textContent = `${prompt} 그림을 그렸어요.`;
  } catch (error) {
    if (run.signal.aborted) return;
    mine.remove();
    reply.remove();
    $("welcome").hidden = messages.length > 0;
    $("question").value = prompt;
    $("status").textContent =
      error instanceof TypeError ? "인터넷 연결을 확인하고 다시 보내 주세요." : error.message;
  } finally {
    if (running === run) {
      running = null;
      $("send").disabled = false;
    }
  }
}

// ── 입장과 입력 ─────────────────────────────────────────────────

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
  const text = $("question").value.trim();
  if (!text || running) return;
  if (imageMode) draw(text);
  else if (text.startsWith("/그림 ")) draw(text.slice(3).trim());
  else ask(text);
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
  attachments = [];
  imageMode = false;
  updatePlaceholder();
  renderAttachments();
  $("messages").replaceChildren();
  $("status").textContent = "";
  $("welcome").hidden = false;
  $("question").focus();
});

const me = await fetch("/api/me").catch(() => null);
if (me?.ok) showRoom((await me.json()).remaining);
else showEnter();
