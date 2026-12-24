// 입장 코드를 통과한 기기에 서명된 쿠키를 주고 확인하는 부분
const COOKIE = "session";
const encoder = new TextEncoder();

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

// 입장 코드를 바꾸면 서명도 바뀌어 기존 기기는 모두 다시 입장해야 한다.
async function sign(text, env) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`${env.SESSION_SECRET}|${env.ACCESS_CODE}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

// 글자를 하나씩 비교하는 시간 차이로 값을 추측하지 못하게 서명끼리 비교한다.
export async function sameText(a, b, env) {
  return (await sign(a, env)) === (await sign(b, env));
}

export async function createCookie(env) {
  const id = crypto.randomUUID();
  const value = `${id}.${await sign(id, env)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=15552000`;
}

export async function readSession(request, env) {
  const match = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)session=([\w-]+)\.([0-9a-f]+)/);
  if (!match) return null;
  return (await sameText(match[2], await sign(match[1], env), env)) ? match[1] : null;
}

// IP 주소를 그대로 저장하지 않기 위해 서명한 값으로 바꾼다.
export async function hiddenIp(request, env) {
  return (await sign(request.headers.get("cf-connecting-ip") ?? "local", env)).slice(0, 24);
}
