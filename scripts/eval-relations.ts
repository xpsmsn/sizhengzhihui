// AI生成
// Evaluates the production pairwise event-relation judge on a user-supplied gold set.
// Usage: node --env-file=.env scripts/eval-relations.ts --gold .data/relation-gold.jsonl
//        [--models default,deepseek-flash] [--split development] [--n 200] [--thresholds <review,tie>]
// The same pair prompt/schema as production is used; receipts make identical re-runs reusable.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { PAIR_SYSTEM, PairSchema, RELATE_PROMPT_VERSION, pairUser } from "@aihot/backend/events/relate";
import { ModelOutputError, chatJson } from "@aihot/backend/providers/llm";
import { completeReceipt } from "@aihot/backend/providers/receipts";
import { evalModels, pmap, positiveInt, safeReportNamePart, usageFor } from "./eval-tools.ts";
import { RELATIONS, STORY_REVIEW_MIN_CONFIDENCE, TIE_MIN_CONFIDENCE, type Relation, type ReportView } from "@aihot/backend/events/relate";
const { values } = parseArgs({ options: { gold: { type: "string", default: ".data/relation-gold.jsonl" }, models: { type: "string" }, n: { type: "string", default: "200" }, split: { type: "string", default: "all" }, concurrency: { type: "string", default: "6" }, seed: { type: "string", default: "7" }, thresholds: { type: "string" }, }, });
async function main() {
  const n = positiveInt(values.n!, "n");
  const concurrency = positiveInt(values.concurrency!, "concurrency");
  const seed = Number(values.seed);
  if (!Number.isInteger(seed)) throw new Error("--seed must be an integer");
  const thresholds = values.thresholds
    ? values.thresholds.split(",").map((value) => Number(value.trim()))
    : DEFAULT_RELATION_THRESHOLDS;
  if (!thresholds.length || thresholds.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error("--thresholds must be comma-separated numbers between 0 and 1");
  }
  const rows = parseRelationGoldJsonl(readFileSync(path.resolve(REPO_ROOT, values.gold!), "utf8"));
  const sample = sampleRelationGold(rows, { split: values.split, n, seed });
  if (!sample.length) throw new Error(`no cases for split ${values.split}`);
  const models = await evalModels(values.models, "groupReview");
  const report: Record<string, unknown> = {};
  for (const model of models) {
    const started = Date.now();
    const requests = new Map<string, ReturnType<typeof chatJson<typeof PairSchema>>>();
    const results = await pmap(sample, concurrency, async (row) => {
      let shared = false;
      try {
        const user = pairUser(toReportView(row.a), toReportView(row.b));
        let request = requests.get(user);
        shared = request !== undefined;
        if (!request) {
          request = (async () => {
            const res = await chatJson({ model, purpose: "eval_relation_pair", subject: `relation-gold:${row.caseId}`, promptVersion: RELATE_PROMPT_VERSION, system: PAIR_SYSTEM, user, schema: PairSchema, temperature: 0, maxTokens: 400, });
            await completeReceipt(sql, res.receiptId);
            return res;
          })();
          requests.set(user, request);
        }
        const res = await request;
        return { row, out: res.data, receiptId: res.receiptId, reused: shared || res.reused, error: null as string | null };
      } catch (error) {
        const receiptId = error instanceof ModelOutputError ? error.receiptId : null;
        return { row, out: null, receiptId, reused: shared, error: String(error).slice(0, 300) };
      }
    });
    const predictions: RelationPrediction[] = results.flatMap((result) =>
      result.out
        ? [{ caseId: result.row.caseId, gold: result.row.gold.relation, relation: result.out.relation, confidence: result.out.confidence, stratum: result.row.samplingContext?.samplingStratum ?? null, }]
        : [],
    );
    const metrics = relationMetrics(predictions, sample.length);
    const usage = await usageFor(results.flatMap((result) => result.receiptId === null ? [] : [result.receiptId]));
    const summary = {
      model,
      n: sample.length,
      evaluated: metrics.evaluated,
      errors: metrics.errors,
      coverage: metrics.coverage,
      accuracy: metrics.accuracy,
      completeAccuracy: metrics.completeAccuracy,
      macroF1: metrics.macroF1,
      reused: results.filter((result) => result.reused).length,
      ...usage,
      wallSeconds: Math.round((Date.now() - started) / 1000),
    };
    const storyThresholds = thresholds.map((threshold) => storyTieMetrics(predictions, threshold, sample.length));
    console.log(JSON.stringify(summary));
    console.log(storyThresholds.map((metric) =>
      `  story t=${metric.threshold} P=${metric.precision} R=${metric.recall} F1=${metric.f1} coverage=${metric.coverage} completeAccuracy=${metric.completeAccuracy}`,
    ).join("\n"));
    report[model] = { summary, confusionMatrix: metrics.confusionMatrix, perClass: metrics.perClass, storyThresholds, cases: results.map((result) => ({ caseId: result.row.caseId, stratum: result.row.samplingContext?.samplingStratum ?? null, gold: result.row.gold.relation, decision: result.out?.relation ?? null, confidence: result.out?.confidence ?? null, a: result.out?.a ?? null, b: result.out?.b ?? null, difference: result.out?.difference ?? null, receiptId: result.receiptId, reused: result.reused, error: result.error, })), };
  }
  const outDir = path.join(REPO_ROOT, ".data/eval");
  mkdirSync(outDir, { recursive: true });
  const splitName = safeReportNamePart(values.split!);
  const file = path.join(outDir, `relations-${splitName}-${sample.length}-${Date.now()}.json`);
  const meta = { split: values.split, n: sample.length, seed, thresholds, promptVersion: RELATE_PROMPT_VERSION, createdAt: new Date().toISOString(), };
  writeFileSync(file, JSON.stringify({ meta, models: report }, null, 2));
  console.log(`report: ${file}`);
}
// AI生成
export interface RelationGoldReport {
  title: string;
  source: string;
  firstParty: boolean;
  publishedAt: string | null;
  summary: string | null;
  frame?: { subject?: string | null; action?: string | null; object?: string | null; occurredAt?: string | null } | null;
}
export interface RelationGoldRow {
  caseId: string;
  a: RelationGoldReport;
  b: RelationGoldReport;
  samplingContext?: { benchmarkSplit?: string; samplingStratum?: string };
  gold: { relation: Relation };
}
export interface RelationPrediction {
  caseId: string;
  gold: Relation;
  relation: Relation;
  confidence: number;
  stratum?: string | null;
}
type RelationMatrix = Record<Relation, Record<Relation, number>>;
export const DEFAULT_RELATION_THRESHOLDS = [...new Set([STORY_REVIEW_MIN_CONFIDENCE, TIE_MIN_CONFIDENCE])];
function record(value: unknown, line: number, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`line ${line}: ${field} must be an object`);
  return value as Record<string, unknown>;
}
function stringField(obj: Record<string, unknown>, key: string, line: number): string {
  const value = obj[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`line ${line}: ${key} must be a non-empty string`);
  return value;
}
function nullableString(obj: Record<string, unknown>, key: string, line: number): string | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`line ${line}: ${key} must be a string or null`);
  return value;
}
function relationField(value: unknown, line: number): Relation {
  if (typeof value !== "string" || !RELATIONS.includes(value as Relation)) {
    throw new Error(`line ${line}: gold.relation must be one of ${RELATIONS.join(", ")}`);
  }
  return value as Relation;
}
function parseFrame(value: unknown, line: number): RelationGoldReport["frame"] {
  if (value === undefined || value === null) return null;
  const obj = record(value, line, "frame");
  return { subject: nullableString(obj, "subject", line), action: nullableString(obj, "action", line), object: nullableString(obj, "object", line), occurredAt: nullableString(obj, "occurredAt", line), };
}
function parseReport(value: unknown, line: number, field: string): RelationGoldReport {
  const obj = record(value, line, field);
  const publishedAt = nullableString(obj, "publishedAt", line);
  if (publishedAt && Number.isNaN(new Date(publishedAt).getTime())) throw new Error(`line ${line}: ${field}.publishedAt is not a valid date`);
  if (obj.firstParty !== undefined && typeof obj.firstParty !== "boolean") throw new Error(`line ${line}: ${field}.firstParty must be a boolean`);
  return { title: stringField(obj, "title", line), source: stringField(obj, "source", line), firstParty: obj.firstParty === true, publishedAt, summary: nullableString(obj, "summary", line), frame: parseFrame(obj.frame, line), };
}
export function parseRelationGoldJsonl(text: string): RelationGoldRow[] {
  const rows: RelationGoldRow[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    if (!raw.trim() || raw.trim().startsWith("//")) continue;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      throw new Error(`line ${line}: invalid JSON: ${String(error)}`);
    }
    const obj = record(value, line, "row");
    const caseId = stringField(obj, "caseId", line);
    if (ids.has(caseId)) throw new Error(`line ${line}: duplicate caseId ${caseId}`);
    ids.add(caseId);
    const sampling = obj.samplingContext === undefined
      ? undefined
      : record(obj.samplingContext, line, "samplingContext");
    const gold = record(obj.gold, line, "gold");
    rows.push({
      caseId,
      a: parseReport(obj.a, line, "a"),
      b: parseReport(obj.b, line, "b"),
      ...(sampling
        ? {
            samplingContext: { benchmarkSplit: nullableString(sampling, "benchmarkSplit", line) ?? undefined, samplingStratum: nullableString(sampling, "samplingStratum", line) ?? undefined, },
          }
        : {}),
      gold: { relation: relationField(gold.relation, line) },
    });
  }
  return rows;
}
export function toReportView(report: RelationGoldReport): ReportView {
  return { title: report.title, source: report.source, firstParty: report.firstParty, at: report.publishedAt ? new Date(report.publishedAt) : null, summary: report.summary, frame: report.frame ?? null, };
}
function rng(seed: number) {
  let state = seed >>> 0;
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
export function sampleRelationGold(
  rows: RelationGoldRow[],
  opts: { split?: string; n?: number; seed?: number } = {},
): RelationGoldRow[] {
  const split = opts.split ?? "all";
  const n = opts.n ?? rows.length;
  const seed = opts.seed ?? 7;
  const pool = split === "all" ? rows : rows.filter((row) => row.samplingContext?.benchmarkSplit === split);
  const rand = rng(seed);
  return pool
    .map((row) => ({ row, key: rand() }))
    .sort((a, b) => a.key - b.key)
    .slice(0, Math.max(0, n))
    .map(({ row }) => row);
}
function emptyMatrix(): RelationMatrix {
  return Object.fromEntries(
    RELATIONS.map((gold) => [gold, Object.fromEntries(RELATIONS.map((predicted) => [predicted, 0]))]),
  ) as RelationMatrix;
}
function round(value: number): number {
  return +value.toFixed(3);
}
export function relationMetrics(predictions: RelationPrediction[], totalCases = predictions.length) {
  const confusionMatrix = emptyMatrix();
  for (const prediction of predictions) confusionMatrix[prediction.gold][prediction.relation]++;
  const perClass = Object.fromEntries(
    RELATIONS.map((relation) => { const tp = confusionMatrix[relation][relation]; const fp = RELATIONS.filter((gold) => gold !== relation).reduce((sum, gold) => sum + confusionMatrix[gold][relation], 0); const support = RELATIONS.reduce((sum, predicted) => sum + confusionMatrix[relation][predicted], 0); const fn = support - tp; const precision = tp / Math.max(1, tp + fp); const recall = tp / Math.max(1, tp + fn); const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall); return [relation, { precision: round(precision), recall: round(recall), f1: round(f1), support }]; }),
  ) as Record<Relation, { precision: number; recall: number; f1: number; support: number }>;
  const correct = RELATIONS.reduce((sum, relation) => sum + confusionMatrix[relation][relation], 0);
  const macroF1 = RELATIONS.reduce((sum, relation) => sum + perClass[relation].f1, 0) / RELATIONS.length;
  const evaluated = predictions.length;
  return { sampleSize: totalCases, evaluated, errors: Math.max(0, totalCases - evaluated), coverage: round(evaluated / Math.max(1, totalCases)), accuracy: round(correct / Math.max(1, evaluated)), completeAccuracy: round(correct / Math.max(1, totalCases)), macroF1: round(macroF1), confusionMatrix, perClass, };
}
const STORY_POSITIVE = new Set<Relation>(["SAME_OCCURRENCE", "SAME_STORY"]);
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } finally {
    await closeDb();
  }
}
export function storyTieMetrics(predictions: RelationPrediction[], threshold: number, totalCases = predictions.length) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const prediction of predictions) {
    const gold = STORY_POSITIVE.has(prediction.gold);
    const predicted = STORY_POSITIVE.has(prediction.relation) && prediction.confidence >= threshold;
    if (predicted && gold) tp++;
    else if (predicted) fp++;
    else if (gold) fn++;
    else tn++;
  }
  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall);
  const evaluated = tp + fp + fn + tn;
  const correct = tp + tn;
  return { threshold, sampleSize: totalCases, evaluated, errors: Math.max(0, totalCases - evaluated), coverage: round(evaluated / Math.max(1, totalCases)), tp, fp, fn, tn, precision: round(precision), recall: round(recall), f1: round(f1), accuracy: round(correct / Math.max(1, evaluated)), completeAccuracy: round(correct / Math.max(1, totalCases)), };
}


