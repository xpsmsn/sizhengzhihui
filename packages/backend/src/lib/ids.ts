// AI生成
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { init } from "@paralleldrive/cuid2";
const cuid25 = init({ length: 25 });
export function newArticleId(): string {
  return cuid25();
}
export function newUuid(): string {
  return randomUUID();
}
export function newShortId(bytes = 9): string {
  return randomBytes(bytes).toString("base64url");
}
export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
export function shortHash(value: string, length = 16): string {
  return sha256(value).slice(0, length);
}
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}
// AI生成
// Shared process lifecycle: already-sent requests finish; subsequent paid work waits for restart.
export const shutdownSignal = new AbortController();
