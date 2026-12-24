// 하루 사용 횟수를 세는 저장소. 대화 내용은 저장하지 않는다.
import { DurableObject } from "cloudflare:workers";

const REST_MS = 60 * 1000;

// Cloudflare 무료 한도가 초기화되는 UTC 0시(한국 오전 9시)에 맞춘다.
const today = () => new Date().toISOString().slice(0, 10);

export class Counter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS usage (day TEXT, name TEXT, count INTEGER, PRIMARY KEY (day, name))");
    this.resting = new Map();
  }

  count(name) {
    return this.sql.exec("SELECT count FROM usage WHERE day = ? AND name = ?", today(), name).toArray()[0]?.count ?? 0;
  }

  // 한도 안이면 1을 더하고 남은 횟수를, 넘었으면 -1을 돌려준다.
  take(name, limit) {
    const used = this.count(name);
    if (used >= limit) return -1;
    if (used === 0) this.sql.exec("DELETE FROM usage WHERE day < ?", today());
    this.sql.exec(
      "INSERT INTO usage VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET count = count + 1",
      today(),
      name,
    );
    return limit - used - 1;
  }

  giveBack(name) {
    this.sql.exec("UPDATE usage SET count = count - 1 WHERE day = ? AND name = ? AND count > 0", today(), name);
  }

  remaining(name, limit) {
    return Math.max(0, limit - this.count(name));
  }

  takeProvider(id, limit) {
    if ((this.resting.get(id) ?? 0) > Date.now()) return false;
    return this.take(`ai:${id}`, limit) >= 0;
  }

  // 방금 실패한 회사는 1분 동안 건너뛴다.
  restProvider(id) {
    this.resting.set(id, Date.now() + REST_MS);
  }
}
