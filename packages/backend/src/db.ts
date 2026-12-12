// AI生成
import postgres from "postgres";
import { config } from "./config.ts";
const numberType = (oid: number) => ({ to: oid, from: [oid], serialize: (value: unknown) => String(value), parse: (value: string) => Number(value), });
export const sql = postgres(config.databaseUrl, { max: Number(process.env.DATABASE_POOL_MAX || 10), idle_timeout: 600, connect_timeout: 10, onnotice: () => {}, connection: { jit: "off" }, types: { int8: numberType(20), numeric: numberType(1700), }, });
export type Sql = typeof sql;
export type Tx = postgres.TransactionSql;
export type Db = Sql | Tx;
export function withCustomPlans<T>(fn: (db: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SET LOCAL plan_cache_mode = force_custom_plan`;
    return fn(tx);
  }) as Promise<T>;
}
export async function closeDb(): Promise<void> {
  await sql.end({ timeout: 5 });
}
export function one<T>(rows: readonly T[]): T {
  const row = rows[0];
  if (row === undefined) throw new Error("expected one row");
  return row;
}
