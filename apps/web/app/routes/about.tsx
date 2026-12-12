import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IntentLink } from "../components/ui/Page";
import { Link, useLoaderData } from "react-router";
import { type SiteContact, type SiteStats } from "@aihot/contracts/site";
import { ABOUT, POLICY, REPORTS, SITE, subjectAfter, withSubject } from "@aihot/site";
import { apiGet, cachedPage } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { organizationLd, pageMeta } from "../lib/seo";
import { Kicker } from "../components/ui/labels";
import { buttonClass } from "../components/ui/Controls";
import { IconArrowRight } from "../components/icons";
import { PhoneBar } from "../components/shell/PhoneBar";
import { type Screen } from "../components/shell/nav";
import { EDITION } from "../features/report/format";

export const handle: Screen = { tab: "me", name: "关于" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: { request: Request }) {
  const [contact, stats] = await Promise.all([
    apiGet<SiteContact>("/api/site/contact", { signal: request.signal }).catch(() => null),
    apiGet<SiteStats>("/api/site/stats", { signal: request.signal }).catch(() => null),
  ]);
  return cachedPage(300, { contact, stats });
}

export function meta() {
  return pageMeta({ title: "关于", description: ABOUT.description, path: "/about", image: "/og/pages/about.png", jsonLd: organizationLd() });
}

const NO_SOURCES: RiverSource[] = [];

function figure(n: number): { value: string; unit: string } {
  return n >= 10_000 ? { value: (n / 10_000).toFixed(1).replace(/\.0$/, ""), unit: "万" } : { value: n.toLocaleString("en-US"), unit: "" };
}

function Figure({ n, unit }: { n: number; unit: string }) {
  const f = figure(n);
  return <div className="flex items-baseline gap-1.5"><span className="num text-[30px] font-black leading-none tracking-[-0.03em] text-ink xl:text-[36px]">{f.value}</span><span className="text-[13px] text-ink-3">{f.unit}{unit}</span></div>;
}

const KIND_ORDER: Array<[string, string]> = [
  ["x_search", "X"],
  ["rss", "RSS"],
  ["web_list", "网页"],
  ["mp_account", "公众号"],
  ["json_list", "接口"],
];

/**
 * The stage columns' rules: one column on phones, two by two from sm, and from lg four in a row whose
 * edges fall on the river's stage boundaries.
 */
const STAGE_CELL = [
  "sm:pr-6 lg:pr-6",
  "border-t sm:border-l sm:border-t-0 sm:pl-6 lg:px-6",
  "border-t sm:pr-6 lg:border-l lg:border-t-0 lg:px-6",
  "border-t sm:border-l sm:pl-6 lg:border-t-0 lg:px-6",
];

interface Stage {
  no: string;
  title: string;
  figure: ReactNode;
  text: string;
  note: ReactNode;
}

function stagesOf(stats: SiteStats | null): Stage[] {
  const kinds = stats ? KIND_ORDER.filter(([k]) => stats.sourceKinds[k]).map(([k, label]) => `${label} ${stats.sourceKinds[k]}`).join(" · ") : null;
  return [
    {
      no: "01",
      title: "采集",
      figure: stats && <Figure n={stats.sources} unit="个信源" />,
      text: ABOUT.steps.collect,
      note: kinds,
    },
    {
      no: "02",
      title: "收录",
      figure: stats && <Figure n={stats.items} unit="条动态" />,
      text: ABOUT.steps.store,
      note: stats && <>过去 24 小时收进 {stats.day.collected.toLocaleString("en-US")} 条</>,
    },
    {
      no: "03",
      title: "精选",
      figure: stats && <Figure n={stats.selected} unit={REPORTS.metricUnits.selectedCount} />,
      text: ABOUT.steps.select,
      note: stats && <>过去 24 小时 {stats.day.selected} 条进了精选</>,
    },
    {
      no: "04",
      title: "成刊",
      figure: stats && <Figure n={stats.reports.weekly + stats.reports.monthly} unit={REPORTS.metricUnits.reportsCovered} />,
      text: ABOUT.steps.publish,
      note: "也可以用 RSS、API、MCP 订阅",
    },
  ];
}

function MakerFace({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img src={src} alt={`${ABOUT.maker?.name ?? ""}的头像`} width={48} height={48} onError={() => setFailed(true)} className="size-11 shrink-0 rounded-full bg-bg-sunk object-cover ring-1 ring-line xl:size-12" />;
}

function QrCard({ src, kind, title, note }: { src: string; kind: string; title: string; note: string }) {
  return <figure className="card flex items-center gap-5 p-5"><img src={src} alt={`${kind}二维码`} width={112} height={112} loading="lazy" className="size-[104px] shrink-0 rounded-tile border border-line bg-white object-contain p-1.5 sm:size-[112px]" /><figcaption className="min-w-0"><div className="text-[12px] text-ink-4">{kind}</div><div className="mt-1 text-[16px] font-semibold leading-snug text-ink">{title}</div><p className="mt-2 text-[13px] leading-[1.7] text-ink-3">{note}</p></figcaption></figure>;
}

/**
 * The optional maker block (ABOUT.maker): a greeting on the left, the contact codes that are set on the
 * right. Without the contact settings (the api did not answer) the codes stay out, as the figures do.
 */
function Maker({ maker, contact }: { maker: NonNullable<typeof ABOUT.maker>; contact: SiteContact | null }) {
  const codes = [
    contact?.wechatQr && maker.wechat ? <QrCard key="wechat" src={contact.wechatQr} kind={maker.wechat.kind} title={maker.wechat.title} note={maker.wechat.note} /> : null,
    contact?.feishuQr && maker.feishu ? <QrCard key="feishu" src={contact.feishuQr} kind={maker.feishu.kind} title={maker.feishu.title} note={maker.feishu.note} /> : null,
  ].filter(Boolean);
  return (
    <section aria-labelledby="maker" className="mt-20 grid gap-10 xl:mt-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16"><div><Kicker>做这个站的人</Kicker><h2 id="maker" className="mt-4 flex items-center gap-3.5 text-[26px] font-black leading-[1.3] tracking-[-0.02em] text-ink xl:gap-4 xl:text-[34px]">{contact?.makerAvatar && <MakerFace src={contact.makerAvatar} />}<span>嗨，我是 <span className="whitespace-nowrap text-accent">{maker.name}</span></span></h2><div className="mt-5 space-y-4 text-[15.5px] leading-[1.9] text-ink-2 xl:text-[16.5px]">{maker.greeting.map((line) => (
            <p key={line}>{line}</p>
          ))}<p className="text-ink-3">它一直在改，改了什么都写在<Link viewTransition to="/changelog" className="text-accent hover:underline">更新日志</Link>里；有想法、遇到问题，去<Link viewTransition to="/feedback" className="text-accent hover:underline">反馈页</Link>告诉我。</p></div></div>{codes.length > 0 && (
        <div className="grid content-start gap-3"><h3 className="text-[15px] font-semibold text-ink">如果觉得有点用，欢迎加入</h3>{codes}</div>
      )}</section>
  );
}

function Latest({ item, className = "" }: { item: SiteStats["latest"][number] | undefined; className?: string }) {
  if (!item) return null;
  return <IntentLink viewTransition to={`/items/${item.id}`} className={`group block ${className}`}><span className="text-[12px] font-semibold tracking-[0.2em] text-accent">最近精选</span><span key={item.id} className="animate-fade-up mt-1.5 block"><span className="line-clamp-2 text-[13.5px] font-semibold leading-[1.55] text-ink transition-colors group-hover:text-accent">{item.title}</span><span className="mt-1 block truncate text-[12px] text-ink-4">{item.source}</span></span></IntentLink>;
}

export default function AboutPage() {
  const { contact, stats } = useLoaderData<typeof loader>();
  const [focus, setFocus] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  const shown = useRef(0);
  const sources = useMemo(() => stats?.sampleSources ?? NO_SOURCES, [stats]);
  const stages = useMemo(() => stagesOf(stats), [stats]);
  const latest = stats?.latest ?? [];
  const onArrive = useCallback(() => {
    const now = Date.now();
    if (now - shown.current < 2800 || latest.length < 2) return;
    shown.current = now;
    setAt((i) => (i + 1) % latest.length);
  }, [latest.length]);
  return (
    <div className="mx-auto max-w-[var(--page-max-reading)] pb-14 lg:pt-3"><PhoneBar back={{ to: "/more", label: "我的" }} title={`关于 ${SITE.name}`} /><header className="grid items-end gap-8 pt-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:pt-0"><div><Kicker>{ABOUT.kicker}</Kicker><h1 data-page-title="" className="mt-5 text-[34px] font-black leading-[1.18] tracking-[-0.03em] text-ink [text-wrap:balance] sm:text-[46px] xl:text-[56px] 2xl:text-[64px]">{ABOUT.headline[0]}<br /><span className="text-accent">{ABOUT.headline[1]}</span></h1><p className="mt-5 max-w-[36em] text-[15.5px] leading-[1.85] text-ink-3 xl:text-[17px]">{ABOUT.lead.split("{sources}").map((part, i) => (
              <Fragment key={i}>{i > 0 && (stats ? <>{" "}<span className="num font-semibold text-ink">{stats.sources}</span>{" "}</> : ABOUT.sourcesFallback)}{part}</Fragment>
            ))}</p></div><div className="flex flex-wrap gap-3 lg:pb-2"><IntentLink to="/" className={buttonClass("primary", "lg")}>看今天的精选 <IconArrowRight size={15} /></IntentLink><IntentLink to="/insights" className={buttonClass("secondary", "lg")}>读政策解读</IntentLink></div></header><section aria-labelledby="how" className="mt-10 xl:mt-14"><h2 id="how" className="sr-only">{`${SITE.name} 怎么工作`}</h2><SignalRiver sources={sources} focus={focus} onArrive={onArrive} className="h-[230px] sm:h-[300px] lg:h-[360px] 2xl:h-[420px]"><Latest item={latest[at]} className="absolute left-[75%] top-[calc(42%+42px)] hidden w-[25%] px-6 lg:block" /></SignalRiver><p className="sr-only">{`示意图：每条线是一个信源；线汇成一束束，代表同一件事的多篇报道；经过精选的闸门，只有少数几束通过，${subjectAfter("进入站点的", "精选")}。`}</p><Latest item={latest[at]} className="mt-2 border-t border-line pt-4 lg:hidden" /><ol className="mt-4 grid grid-cols-1 border-t border-line-strong sm:grid-cols-2 lg:mt-0 lg:grid-cols-4">{stages.map((s, i) => (
            <li key={s.no} tabIndex={0} onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(null)} onFocus={() => setFocus(i)} onBlur={() => setFocus(null)} className={`border-line py-6 outline-none transition-colors ${STAGE_CELL[i]} ${focus === i ? "bg-accent-softer" : ""}`} ><div className="flex items-baseline gap-2.5"><span className="num text-[12px] font-bold tracking-[0.12em] text-accent">{s.no}</span><h3 className="text-[17px] font-bold text-ink">{s.title}</h3></div>{s.figure && <div className="mt-4">{s.figure}</div>}<p className="mt-3 text-[14px] leading-[1.8] text-ink-3">{s.text}</p>{s.note && <p className="mt-3 text-[12px] text-ink-4">{s.note}</p>}</li>
          ))}</ol></section>{ABOUT.maker && <Maker maker={ABOUT.maker} contact={contact} />}<p className="mt-16 well rounded-card px-5 py-4 text-[13px] leading-[1.85] text-ink-3">{ABOUT.copyright[0]}<Link viewTransition to="/feedback" className="text-accent hover:underline">反馈页</Link>{ABOUT.copyright[1]}</p><footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-[12.5px] text-ink-4"><span>{SITE.footerNote}</span><nav className="flex gap-5" aria-label="规则与隐私"><Link viewTransition id={ABOUT.termsAnchor ?? undefined} to="/terms" className="transition-colors hover:text-accent" >{POLICY.terms.name}</Link><Link viewTransition to="/privacy" className="transition-colors hover:text-accent">隐私说明</Link></nav></footer></div>
  );
}

// The about page's river. Every line is one of the site's real sources (hover names it). Lines run in
// from the left, gather into bundles (many reports of one story), meet the 精选 gate that lets a few
// bundles through, and the ones that pass turn teal and run into a small newspaper: the day's report.
// Pulses carry items along the lines; most stop at the gate, and each that reaches the paper calls
// onArrive (the page brings up the next latest 精选). The four stages line up with the columns under
// the canvas, and `focus` lights one of them. On first sight the river flows in from the left once.
// Theme-aware, paused off screen; reduced motion draws it still. The canvas only illustrates: what it
// says is also written in the page.

export interface RiverSource {
  name: string;
  kind: string;
  heatOnly: boolean;
}

export const STAGES = [0, 0.25, 0.5, 0.75, 1] as const;

const STEP = 3;
const KIND: Record<string, string> = { x_search: "X 账号", rss: "RSS", web_list: "网页", mp_account: "公众号", json_list: "接口" };
const FLASH_MS = 900;
const INTRO_MS = 1800;
const easeInOut = (u: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, u)))) / 2;

type RGB = [number, number, number];
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Strand {
  ys: Float32Array;
  end: number;
  bundle: number;
  pass: boolean;
  source: RiverSource | null;
}

interface Bundle {
  y: number;
  n: number;
  kept: boolean;
  half: number;
}

interface Layout {
  w: number;
  h: number;
  strands: Strand[];
  bundles: Bundle[];
  x1: number;
  x2: number;
  gate: number;
  xo: number;
  out: number;
  paper: { x: number; y: number; w: number; h: number };
}

function layout(w: number, h: number, sources: RiverSource[]): Layout {
  const rand = prng(20260928 + sources.length);
  const n = Math.max(40, Math.min(160, Math.round(w / 7.5)));
  const B = w >= 900 ? 9 : w >= 560 ? 7 : 5;
  const K = B >= 9 ? 3 : 2;
  const kept = new Set(Array.from({ length: K }, (_, k) => Math.round(((k + 0.5) * B) / K - 0.5)));
  const pad = Math.max(14, h * 0.07);
  const x1 = w * STAGES[1];
  const x2 = w * STAGES[2];
  const gate = w * 0.625;
  const xo = w * 0.8;
  const out = h * 0.42;
  const pw = Math.max(26, Math.min(46, w * 0.042));
  const ph = pw * 1.32;
  const paper = { x: w * 0.875 - pw / 2, y: out - ph / 2, w: pw, h: ph };
  const weights = Array.from({ length: B }, () => 0.45 + rand() ** 1.6 * 1.9);
  const total = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((x) => Math.max(2, Math.round((x / total) * n)));
  let diff = n - sizes.reduce((a, b) => a + b, 0);
  for (let i = 0; diff !== 0; i = (i + 1) % B) {
    if (diff > 0) {
      sizes[i]!++;
      diff--;
    } else if (sizes[i]! > 2) {
      sizes[i]!--;
      diff++;
    }
  }
  const spacing = Math.max(0.8, Math.min(1.6, (h * 0.075) / Math.max(...sizes)));
  const bundles: Bundle[] = sizes.map((size, j) => ({ y: h * 0.14 + ((j + 0.5) / B) * h * 0.72, n: size, kept: kept.has(j), half: (size * spacing) / 2 }));
  const cols = Math.ceil(w / STEP) + 1;
  const strands: Strand[] = [];
  let i = 0;
  sizes.forEach((size, j) => {
    const b = bundles[j]!;
    const mean = pad + ((i + size / 2) / n) * (h - 2 * pad);
    for (let r = 0; r < size; r++, i++) {
      const y0 = pad + ((i + 0.5) / n) * (h - 2 * pad) + (rand() - 0.5) * ((h - 2 * pad) / n) * 0.8;
      const amp = 2 + rand() * 5;
      const freq = (Math.PI * 2) / (70 + rand() * 140);
      const phase = rand() * Math.PI * 2;
      const off = (r - (size - 1) / 2) * spacing;
      const yA = y0 + (mean - y0) * 0.25 + amp * 0.4 * Math.sin(freq * x1 + phase);
      const ys = new Float32Array(cols);
      for (let c = 0; c < cols; c++) {
        const x = c * STEP;
        if (x <= x1) {
          const u = x / x1;
          ys[c] = y0 + (mean - y0) * 0.25 * smooth(u) + amp * (1 - 0.6 * u) * Math.sin(freq * x + phase);
        } else if (x <= x2) ys[c] = yA + (b.y + off - yA) * smooth((x - x1) / (x2 - x1));
        else if (!b.kept || x <= gate) ys[c] = b.y + off;
        else if (x <= xo) ys[c] = b.y + off + (out + off * 0.5 - b.y - off) * smooth((x - gate) / (xo - gate));
        else ys[c] = out + off * 0.5;
      }
      const source = sources.length > 0 ? sources[i % sources.length]! : null;
      strands.push({ ys, end: b.kept ? paper.x : gate + w * 0.045, bundle: j, pass: b.kept && !source?.heatOnly, source });
    }
  });
  return { w, h, strands, bundles, x1, x2, gate, xo, out, paper };
}

function trace(ctx: CanvasRenderingContext2D, s: Strand, from: number, to: number) {
  const a = Math.max(0, Math.floor(from / STEP));
  const b = Math.min(s.ys.length - 1, Math.ceil(to / STEP));
  ctx.beginPath();
  ctx.moveTo(Math.max(from, 0), s.ys[a]!);
  for (let c = a + 1; c <= b; c++) ctx.lineTo(Math.min(c * STEP, to), s.ys[c]!);
}

interface Colors {
  ink: RGB;
  accent: RGB;
  line: RGB;
  surface: RGB;
  bg: RGB;
  dark: boolean;
}

function readColors(probe: CanvasRenderingContext2D): Colors {
  const root = getComputedStyle(document.documentElement);
  const parse = (css: string, fallback: RGB): RGB => {
    if (!css) return fallback;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = `rgb(${fallback.join(",")})`;
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!];
  };
  const bg = parse(getComputedStyle(document.body).backgroundColor, [250, 249, 246]);
  return {
    ink: parse(root.getPropertyValue("--ink").trim(), [32, 42, 48]),
    accent: parse(root.getPropertyValue("--accent").trim(), [23, 107, 117]),
    line: parse(root.getPropertyValue("--line-strong").trim(), [200, 205, 205]),
    surface: parse(root.getPropertyValue("--surface").trim(), [255, 255, 255]),
    bg,
    dark: bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11 < 110,
  };
}

function paintStatic(ctx: CanvasRenderingContext2D, L: Layout, col: Colors) {
  const base = col.dark ? 0.2 : 0.13;
  ctx.clearRect(0, 0, L.w, L.h);
  ctx.lineWidth = 1;
  ctx.lineJoin = "round";
  for (const s of L.strands) {
    const kept = L.bundles[s.bundle]!.kept;
    trace(ctx, s, 0, Math.min(s.end, L.gate));
    ctx.strokeStyle = rgba(col.ink, base);
    ctx.stroke();
    trace(ctx, s, L.gate, s.end);
    if (kept) ctx.strokeStyle = rgba(col.accent, col.dark ? 0.6 : 0.45);
    else {
      const g = ctx.createLinearGradient(L.gate, 0, s.end, 0);
      g.addColorStop(0, rgba(col.ink, base));
      g.addColorStop(1, rgba(col.ink, 0));
      ctx.strokeStyle = g;
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(L.xo, L.out);
  ctx.lineTo(L.paper.x, L.out);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = rgba(col.accent, 0.95);
  ctx.stroke();
  const top = L.h * 0.05;
  const bottom = L.h * 0.95;
  const gaps = L.bundles.filter((b) => b.kept).map((b) => [b.y - b.half - 7, b.y + b.half + 7] as const);
  ctx.lineWidth = 1;
  ctx.strokeStyle = rgba(col.line, 1);
  ctx.beginPath();
  let y = top;
  for (const [a, b] of gaps) {
    ctx.moveTo(L.gate, y);
    ctx.lineTo(L.gate, a);
    y = b;
  }
  ctx.moveTo(L.gate, y);
  ctx.lineTo(L.gate, bottom);
  ctx.stroke();
  for (const [a, b] of gaps) {
    for (const yy of [a, b]) {
      ctx.beginPath();
      ctx.moveTo(L.gate - 4, yy);
      ctx.lineTo(L.gate + 4, yy);
      ctx.stroke();
    }
  }
  paintPaper(ctx, L, col, 0);
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  const fade = ctx.createLinearGradient(0, 0, Math.min(64, L.w * 0.06), 0);
  fade.addColorStop(0, "rgba(0,0,0,1)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, Math.min(64, L.w * 0.06), L.h);
  ctx.restore();
}

function paintPaper(ctx: CanvasRenderingContext2D, L: Layout, col: Colors, glow: number) {
  const p = L.paper;
  ctx.save();
  if (glow > 0) {
    ctx.shadowColor = rgba(col.accent, 0.55 * glow);
    ctx.shadowBlur = 18 * glow;
  }
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(p.x, p.y, p.w, p.h, 5);
  else ctx.rect(p.x, p.y, p.w, p.h);
  ctx.fillStyle = rgba(col.surface, 1);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1;
  ctx.strokeStyle = glow > 0 ? rgba(col.accent, 0.35 + 0.65 * glow) : rgba(col.line, 1);
  ctx.stroke();
  ctx.restore();
  const ix = p.x + p.w * 0.17;
  const iw = p.w * 0.66;
  ctx.fillStyle = rgba(col.accent, 1);
  ctx.fillRect(ix, p.y + p.h * 0.13, iw * 0.42, Math.max(2, p.w * 0.06));
  ctx.fillStyle = glow > 0 ? rgba(col.accent, 0.5 + 0.5 * glow) : rgba(col.ink, 0.82);
  ctx.fillRect(ix, p.y + p.h * 0.29, iw * 0.9, Math.max(2, p.w * 0.075));
  ctx.fillStyle = rgba(col.ink, col.dark ? 0.4 : 0.26);
  for (let r = 0; r < 4; r++) {
    const yy = p.y + p.h * (0.47 + r * 0.12);
    ctx.fillRect(ix, yy, iw * 0.45, 1);
    ctx.fillRect(ix + iw * 0.55, yy, iw * 0.45, 1);
  }
}

interface Pulse {
  s: number;
  x: number;
  v: number;
}

export function SignalRiver({
  sources,
  focus,
  onArrive,
  className = "",
  children,
}: {
  sources: RiverSource[];
  focus: number | null;
  onArrive?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef(focus);
  const arriveRef = useRef(onArrive);
  const redrawRef = useRef<() => void>(() => {});
  arriveRef.current = onArrive;
  useEffect(() => {
    focusRef.current = focus;
    redrawRef.current();
  }, [focus]);
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const label = labelRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !label || !ctx) return;
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const layer = document.createElement("canvas");
    const lctx = layer.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let L: Layout | null = null;
    let col = readColors(probe);
    let dpr = 1;
    let pulses: Pulse[] = [];
    let passing: number[] = [];
    let spawnDebt = 0;
    let flashAt = -Infinity;
    let hover: { s: number | null; bundle: number | null; paper: boolean } | null = null;
    let frame = 0;
    let last = 0;
    let introAt = still ? -Infinity : 0;
    const box = wrap.getBoundingClientRect();
    let visible = box.bottom > 0 && box.top < window.innerHeight;
    let disposed = false;
    const build = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w < 10 || h < 10) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const c of [canvas, layer]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      L = layout(w, h, sources);
      passing = L.strands.flatMap((s, i) => (s.pass ? [i] : []));
      pulses = [];
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintStatic(lctx, L, col);
    };
    const draw = (now: number) => {
      if (!L) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const reveal = introAt === 0 ? 0 : easeInOut((now - introAt) / INTRO_MS);
      if (reveal < 1) {
        const edge = (L.w + 80) * reveal;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, Math.max(0, edge) * dpr, canvas.height);
        ctx.clip();
        ctx.drawImage(layer, 0, 0);
        ctx.restore();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const soft = ctx.createLinearGradient(edge - 80, 0, edge, 0);
        soft.addColorStop(0, rgba(col.bg, 0));
        soft.addColorStop(1, rgba(col.bg, 1));
        ctx.fillStyle = soft;
        ctx.fillRect(edge - 80, 0, 80, L.h);
        return;
      }
      ctx.drawImage(layer, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (hover && (hover.s !== null || hover.bundle !== null)) {
        const lit = hover.bundle !== null ? L.strands.filter((s) => s.bundle === hover!.bundle) : [L.strands[hover.s!]!];
        ctx.lineWidth = lit.length > 1 ? 1 : 1.5;
        for (const s of lit) {
          const kept = L.bundles[s.bundle]!.kept;
          trace(ctx, s, 0, Math.min(s.end, L.gate));
          ctx.strokeStyle = rgba(col.ink, lit.length > 1 ? 0.45 : 0.9);
          ctx.stroke();
          trace(ctx, s, L.gate, s.end);
          ctx.strokeStyle = kept ? rgba(col.accent, 0.95) : rgba(col.ink, lit.length > 1 ? 0.3 : 0.6);
          ctx.stroke();
        }
      }
      const trail = Math.max(24, Math.min(56, L.w * 0.04));
      ctx.lineWidth = 1.8;
      for (const p of pulses) {
        const s = L.strands[p.s]!;
        const head = Math.min(p.x, s.end);
        if (head <= 0) continue;
        const tail = Math.max(0, head - trail);
        let c = col.ink;
        let a = col.dark ? 0.85 : 0.7;
        if (head >= L.gate) {
          if (s.pass) {
            c = col.accent;
            a = 1;
          } else a *= Math.max(0, 1 - (head - L.gate) / (s.end - L.gate));
        }
        if (a <= 0.01) continue;
        const g = ctx.createLinearGradient(tail, 0, head, 0);
        g.addColorStop(0, rgba(c, 0));
        g.addColorStop(1, rgba(c, a));
        trace(ctx, s, tail, head);
        ctx.strokeStyle = g;
        ctx.stroke();
      }
      const f = (now - flashAt) / FLASH_MS;
      if (f >= 0 && f < 1) paintPaper(ctx, L, col, 1 - f);
      const fx = focusRef.current;
      if (fx !== null && fx !== undefined) {
        ctx.fillStyle = rgba(col.bg, 0.62);
        for (let k = 0; k < 4; k++) if (k !== fx) ctx.fillRect(L.w * STAGES[k]!, 0, L.w * (STAGES[k + 1]! - STAGES[k]!), L.h);
      }
    };
    const tick = (now: number) => {
      frame = 0;
      if (disposed || !L) return;
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      if (!introAt) introAt = now;
      if (now - introAt < INTRO_MS * 0.8) {
        draw(now);
        schedule();
        return;
      }
      spawnDebt += dt * (L.w >= 900 ? 7 : 4.5);
      while (spawnDebt >= 1 && pulses.length < 80) {
        spawnDebt -= 1;
        const s = passing.length > 0 && Math.random() < 0.11 ? passing[Math.floor(Math.random() * passing.length)]! : Math.floor(Math.random() * L.strands.length);
        pulses.push({ s, x: -Math.random() * 30, v: L.w * (0.12 + Math.random() * 0.06) });
      }
      const kept: Pulse[] = [];
      for (const p of pulses) {
        p.x += p.v * dt;
        const s = L.strands[p.s]!;
        if (p.x < s.end) kept.push(p);
        else if (s.pass) {
          flashAt = now;
          arriveRef.current?.();
        }
      }
      pulses = kept;
      draw(now);
      schedule();
    };
    const schedule = () => {
      if (!frame && !still && visible && !document.hidden && !disposed) frame = requestAnimationFrame(tick);
    };
    const redraw = () => {
      if (still || !frame) draw(performance.now());
    };
    redrawRef.current = redraw;
    const place = (x: number, y: number, title: string, note: string) => {
      const [t, n] = label.children as unknown as [HTMLElement, HTMLElement];
      t.textContent = title;
      n.textContent = note;
      n.hidden = !note;
      label.hidden = false;
      const w = label.offsetWidth;
      const left = Math.min(Math.max(8, x + 14), wrap.clientWidth - w - 8);
      const top = Math.max(8, y + 16);
      label.style.transform = `translate(${left}px, ${top}px)`;
    };
    const onMove = (e: PointerEvent) => {
      if (!L) return;
      const box = wrap.getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      const p = L.paper;
      if (x >= p.x - 8 && x <= p.x + p.w + 8 && y >= p.y - 8 && y <= p.y + p.h + 8) {
        hover = { s: null, bundle: null, paper: true };
        place(x, y, withSubject("周报"), EDITION.weekly);
        redraw();
        return;
      }
      const c = Math.round(x / STEP);
      let best = -1;
      let dist = 7;
      L.strands.forEach((s, i) => {
        if (x > s.end + 2) return;
        const d = Math.abs(s.ys[Math.min(c, s.ys.length - 1)]! - y);
        if (d < dist) {
          dist = d;
          best = i;
        }
      });
      if (best < 0) {
        onLeave();
        return;
      }
      const s = L.strands[best]!;
      const b = L.bundles[s.bundle]!;
      if (x < L.x2) {
        hover = { s: best, bundle: null, paper: false };
        const kind = s.source ? (KIND[s.source.kind] ?? "信源") : "信源";
        place(x, y, s.source ? s.source.name : "一个信源", s.source?.heatOnly ? `${kind} · 只计入热度` : kind);
      } else {
        hover = { s: null, bundle: s.bundle, paper: false };
        if (x < L.gate) place(x, y, "同一件事", `${b.n} 个来源的报道合成一条`);
        else if (b.kept) place(x, y, "进了精选", "有信息量，分数也够");
        else place(x, y, "没进精选", "信息不够、重复或只是营销");
      }
      redraw();
    };
    const onLeave = () => {
      hover = null;
      label.hidden = true;
      redraw();
    };
    const resize = new ResizeObserver(() => {
      build();
      redraw();
    });
    const recolour = () => {
      col = readColors(probe);
      if (L) paintStatic(lctx, L, col);
      redraw();
    };
    const theme = new MutationObserver(recolour);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const seen = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      last = 0;
      schedule();
    });
    const onVisibility = () => {
      last = 0;
      schedule();
    };
    build();
    draw(performance.now());
    schedule();
    resize.observe(wrap);
    seen.observe(wrap);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    scheme.addEventListener("change", recolour);
    document.addEventListener("visibilitychange", onVisibility);
    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointerleave", onLeave);
    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      redrawRef.current = () => {};
      resize.disconnect();
      seen.disconnect();
      theme.disconnect();
      scheme.removeEventListener("change", recolour);
      document.removeEventListener("visibilitychange", onVisibility);
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointerleave", onLeave);
    };
  }, [sources]);
  return <div ref={wrapRef} className={`relative ${className}`}><canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 size-full" /><div ref={labelRef} hidden className="pointer-events-none absolute left-0 top-0 z-10 max-w-[240px] rounded-control bg-surface px-2.5 py-1.5 shadow-[0_6px_20px_rgba(0,0,0,0.08)] ring-1 ring-line"><div className="truncate text-[12.5px] font-semibold text-ink" /><div className="mt-0.5 truncate text-[12px] text-ink-4" /></div>{children}</div>;
}
