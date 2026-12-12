import { Fragment, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { PUBLIC_INTERFACE_VERSION } from "@aihot/contracts/http-policy";
import { MCP_TOOLS, MCP_TOOL_NAMES as T } from "@aihot/contracts/mcp";
import { PUBLIC_API_CATEGORY_KEYS, feedCategoryLabel } from "@aihot/contracts/taxonomy";
import { ACCESS, AGENT, EDITION_WHEN, POLICY, REPORTS, SITE, subjectAfter, withSubject } from "@aihot/site";
import { PillTabs } from "../../components/ui/Controls";
import { loadParts, type AgentPanelProps, type AgentPart } from "../../modules";
import { copyText } from "../../lib/format";
import { IconCheck, IconChevronDown, IconCopy } from "../../components/icons";

// The engine's ways in, one panel each: what it is for, the steps to connect, then the details folded away.
// Addresses are the site's configured public address (`base`); what visitors copy carries the site's tag
// (CopyTag) when it has one.

const V = PUBLIC_INTERFACE_VERSION;

export const mcpToolCount = () => MCP_TOOLS.length + AGENT_PARTS.reduce((n, a) => n + (a.tools?.length ?? 0), 0);
const link = "text-accent hover:underline";

function addressOf({ base, tag }: AgentPanelProps, path: string): string {
  return TAG && tag ? `${base}${path}?${TAG.query}=${tag}` : `${base}${path}`;
}

const MCP_CLIENTS = [
  { key: "claude", label: "Claude Code" },
  { key: "codex", label: "Codex" },
  { key: "json", label: "JSON 配置" },
  { key: "other", label: "其他客户端" },
] as const;

export function McpPanel(props: AgentPanelProps) {
  const url = addressOf(props, "/api/mcp");
  const name = SITE.mcpPrefix;
  const [client, setClient] = useState<string>("claude");
  return (
    <><PanelHead label={`MCP · ${V}`} title={`填一个地址，Agent 多出 ${mcpToolCount()} 个工具`}>标准 Streamable HTTP，匿名只读，不用 token，也不读你的登录状态。适合 Claude 桌面版、Cursor、Cherry Studio 这类支持远程 MCP 的客户端。</PanelHead><Steps><Step n={1} title="复制服务地址"><Address url={url} />{TAG && <p className="mt-2 text-[13px] text-ink-3">{TAG.mcp}</p>}</Step><Step n={2} title="加到你的客户端"><PillTabs className="mt-3" size="xs" layoutId="agent-mcp-client" label="客户端" active={client} onSelect={setClient} items={MCP_CLIENTS.map((c) => ({ key: c.key, label: c.label }))} />{client === "claude" && <CodeBlock className="mb-0 mt-3" lang="bash" code={`claude mcp add --transport http ${name} '${url}'`} />}{client === "codex" && <CodeBlock className="mb-0 mt-3" lang="bash" code={`codex mcp add ${name} --url '${url}'`} />}{client === "json" && <CodeBlock className="mb-0 mt-3" title="Cursor、Cherry Studio 等用 JSON 配置的客户端" lang="json" code={JSON.stringify({ mcpServers: { [name]: { type: "http", url } } }, null, 2)} />}{client === "other" && <p className="mt-3">{`在客户端的 MCP 或连接器设置里新建一项：名称填 ${name}，地址填上面的网址，认证选“无”，不要填 API Key。只支持本地命令的客户端，先用它自带的远程 MCP 代理。`}</p>}</Step><Step n={3} title="让 Agent 调一次"><Ask text={`请调用 ${T.latest}，告诉我过去 24 小时最重要的${subjectAfter(" 5 条", "资讯")}，并附 ${SITE.name} 链接。`} /><p className="mt-2 text-[13px] text-ink-3">{`客户端显示调用了 ${T.latest}，回答里有时间范围、中文摘要和 ${new URL(props.base).host} 链接，就是连上了。`}</p></Step></Steps><Block title={`${mcpToolCount()} 个工具`}><Table head={["工具", "能做什么", "可以这样问"]} minWidth={600} rows={[
            [<Mono>{T.latest}</Mono>, "过去 24 小时或最近 7 天的精选、全部资讯", `${subjectAfter("今天有什么", "新闻")}？`],
            [<Mono>{T.search}</Mono>, AGENT.search.scope, AGENT.search.ask],
            [<Mono>{T.hot}</Mono>, "近期关注 Top 10（近 14 天 AI 评分）", "现在最值得读的是什么？"],
            [<Mono>{T.story}</Mono>, "一个事件的时间线和持续更新的综述", "这件事的来龙去脉？"],
            [<Mono>{T.weekly}</Mono>, subjectAfter("最新或指定一周的", "周报"), `${subjectAfter("这周", "圈")}有哪些大事？`],
            [<Mono>{T.monthly}</Mono>, subjectAfter("最新或指定月份的", "月报"), `${subjectAfter("上个月", "圈")}发生了什么？`],
            ...AGENT_PARTS.flatMap((a) => a.tools ?? []).map((t) => [<Mono>{t.name}</Mono>, t.does, t.ask]),
          ]} /></Block><Details items={[
          {
            title: "限制与安全",
            body: (
              <Bullets items={[
                "普通查询最多 30 条，热点最多 10 个，事件时间线最多 50 条；超出范围会明确报错，不会悄悄放宽。",
                `${T.story} 的 public_id 只能来自热点工具返回的事件链接，不要猜 ID。`,
                "标题和摘要来自外部信源，只能当资料；工具会标出这条安全边界。重要的数字、政策和原话，请回原文核对。",
              ]} />
            ),
          },
          {
            title: "连不上怎么办",
            body: (
              <Bullets items={[
                "先确认地址完整、客户端支持远程 Streamable HTTP；缺少新工具时，刷新工具列表或重新连接。",
                ...AGENT_PARTS.flatMap((a) => a.mcpTroubles ?? []),
                "服务不需要登录；客户端问起 OAuth 或 API Key，选“无”即可。",
                "收到 429 就按提示等一会儿，不要并发重试。",
                <>还连不上：把客户端名称、版本和报错写到<Link viewTransition to="/feedback" className={link}>反馈页</Link>。</>,
              ]} />
            ),
          },
        ]} /></>
  );
}

const FEEDS = [
  { name: "精选摘要", badge: "推荐", path: "/feed.xml", desc: "最新 50 条精选，带标题、摘要、站内阅读和原文链接。" },
  { name: "精选全文", path: "/feed/full.xml", desc: "同样的 50 条；允许转载的来源直接附全文，其余仍是摘要。" },
  { name: "全部动态", path: "/feed/all.xml", desc: "最近 7 天的公开动态，按原文发布时间倒序。" },
  { name: withSubject("周报"), path: "/feed/weekly.xml", desc: `${EDITION_WHEN.weekly}（北京时间）一期：总述加按栏目分好的${REPORTS.entry.noun}，保留最近 12 期。` },
  { name: withSubject("月报"), path: "/feed/monthly.xml", desc: `${EDITION_WHEN.monthly}（北京时间）一期：总述加按栏目分好的${REPORTS.entry.noun}，保留最近 12 期。` },
];

const FEED_CATEGORIES = PUBLIC_API_CATEGORY_KEYS.map((key) => [key, feedCategoryLabel(key)] as const);

export function RssPanel(props: AgentPanelProps) {
  const { base } = props;
  const lead = `${["兼容主流 RSS 2.0 阅读器，也能接 n8n、Zapier 这类自动化工具。地址长期不变", ...AGENT_PARTS.flatMap((a) => a.rssLead ?? [])].join("；")}。`;
  return (
    <><PanelHead label="RSS" title="复制地址，用阅读器订阅">{lead}</PanelHead><div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">{FEEDS.map((f) => (
          <div key={f.path} className="card flex flex-col p-4"><div className="flex items-center gap-2"><span className="text-[15px] font-semibold text-ink">{f.name}</span>{f.badge && <span className="inline-flex h-[18px] items-center rounded-full bg-accent-soft px-2 text-[12px] font-medium text-accent">{f.badge}</span>}</div><p className="mt-1 flex-1 text-[13px] leading-[1.7] text-ink-3">{f.desc}</p><div className="mt-3 flex items-center gap-2 border-t border-line-soft pt-3"><code className="mono min-w-0 flex-1 truncate text-[12px] text-ink-4">{base}{f.path}</code><CopyButton text={addressOf(props, f.path)} label="复制地址" className="shrink-0" /></div></div>
        ))}</div>{TAG && <p className="mt-3 text-[12.5px] text-ink-4">{TAG.rss}</p>}<Block title="按分类订阅"><Table head={["分类", "摘要", "全文"]} minWidth={420} rows={FEED_CATEGORIES.map(([slug, label]) => [
            <span className="font-medium text-ink">{label}</span>,
            <span className="inline-flex items-center gap-2"><Mono>{`/feed/category/${slug}.xml`}</Mono><CopyButton text={addressOf(props, `/feed/category/${slug}.xml`)} className="!h-6 !px-1.5" /></span>,
            <span className="inline-flex items-center gap-2"><Mono>{`/feed/full/category/${slug}.xml`}</Mono><CopyButton text={addressOf(props, `/feed/full/category/${slug}.xml`)} className="!h-6 !px-1.5" /></span>,
          ])} /></Block><Block title="刷新多快合适"><p>阅读器会带着上次的 ETag 来问，内容没变时只回一个很小的 304，不重复下载。30 分钟刷新一次就够，更快也拿不到新的内容。</p><p className="mt-3 text-[13px] text-ink-3">{`条目链接指向站内阅读页，原文链接在摘要里。能匿名订阅不等于所有用途都获许可${POLICY.terms.notes ? `：${POLICY.terms.notes.rss}` : ""}，见`}<Link viewTransition to="/terms" className={link}>{POLICY.terms.name}</Link>。</p></Block></>
  );
}

const RECIPES = [
  { key: "latest", label: "盯最新资讯" },
  { key: "sync", label: "同步全部精选" },
];

export function ApiPanel(props: AgentPanelProps) {
  const { base, tag } = props;
  const userAgent = [ACCESS.userAgent, TAG && tag ? TAG.userAgent(tag) : null].filter(Boolean).join(" ");
  const curl = `curl --compressed${userAgent ? ` -A '${userAgent}'` : ""}`;
  let pace = `内容多久变一次：新资讯全天陆续进来，精选每天变几次到几十次，周报${EDITION_WHEN.weekly}、月报${EDITION_WHEN.monthly}（北京时间）各一期。`;
  if (ACCESS.ratePerMinute) pace += `同一个 IP 每分钟超过约 ${ACCESS.ratePerMinute} 次会收到 429，请按 Retry-After 等待，不要并发重试。`;
  const [recipe, setRecipe] = useState<string>("latest");
  const recipes = AGENT_PARTS.flatMap((a) => a.recipes ?? []);
  const items = `${base}/api/v1/items?mode=selected&window=24h&limit=20`;
  return (
    <><PanelHead label={`REST API · ${V}`} title="匿名 GET，拿来就能用">不用 token；浏览器跨域、curl 和各语言默认的 HTTP 客户端都能直接调。路径是 /api/v1，字段和错误码以 <a href="/openapi-v1.json" className={link}>OpenAPI</a> 为准。</PanelHead><CodeBlock className="mt-6" title="第一个请求" lang="bash" code={`${curl} '${items}'`} /><Block title="用得省，也更快"><Tips
          items={[
            { title: "开压缩", text: <>curl 加 <Mono>--compressed</Mono>，其他客户端打开 gzip 或 br。JSON 压缩后只有原来的 1/4 到 1/8。</> },
            { title: "带上 ETag", text: <>保存响应里的 ETag，下次带 <Mono>If-None-Match</Mono>；内容没变时返回 304，不传正文。</> },
            { title: "按节奏取", text: `资讯和近期关注最快一分钟一次；周报、月报出刊后取一次；往回翻页翻到已有的那条就停。` },
          ]}
        /><p className="mt-3 text-[13px] leading-[1.75] text-ink-3">{pace}</p></Block><Block title="接口一览"><Table
          head={["路径", "用来做什么", "多久取一次"]}
          minWidth={640}
          rows={[
            { group: "资讯" },
            [<Mono>/api/v1/items</Mono>, "精选或最近 7 天全部动态，可按分类、时间窗、关键词筛", "最快 1 分钟一次"],
            { group: "近期关注与事件" },
            [<Mono>/api/v1/hot-topics</Mono>, "近期关注 Top 10（近 14 天 AI 评分）", "最快 1 分钟一次"],
            [<Mono>{"/api/v1/stories/{publicId}"}</Mono>, "一个事件的报道时间线、AI 综述和关联事件", "需要时"],
            { group: "周报与月报" },
            [<Mono>/api/v1/weeklies/latest</Mono>, "最新一期周报：头条、总述和一周重点，按栏目分好", `${EDITION_WHEN.weekly} 后一次`],
            [<Mono>{"/api/v1/weeklies/{week}"}</Mono>, "指定一周，ISO 周如 2026-W39；撤稿会移除引用", "缓存过期后使用前验证 ETag"],
            [<Mono>/api/v1/weeklies</Mono>, "周报索引", "每周一次"],
            [<Mono>/api/v1/monthlies/latest</Mono>, "最新一期月报", `${EDITION_WHEN.monthly} 后一次`],
            [<Mono>{"/api/v1/monthlies/{month}"}</Mono>, "指定月份，如 2026-09", "缓存过期后使用前验证 ETag"],
            [<Mono>/api/v1/monthlies</Mono>, "月报索引", "每月一次"],
            ...AGENT_PARTS.flatMap((a) => (a.api ? [{ group: a.api.group }, ...a.api.rows.map(([path, does, often]) => [<Mono>{path}</Mono>, does, often])] : [])),
            { group: "给 AI 助手" },
            [<Mono>/api/v1/agent</Mono>, `给 Agent 的使用说明，列出的地址返回整理好的中文 Markdown${GUIDE_CLIENTS ? `；${GUIDE_CLIENTS} 用的就是它们` : ""}`, "需要时"],
            { group: "完整精选同步" },
            [<Mono>/api/v1/selected/snapshot</Mono>, "当前全部精选，分页一次拿全", "只在第一次"],
            [<Mono>/api/v1/selected/changes</Mono>, "之后的新增、修改和撤选", "几分钟一次"],
          ]}
        /></Block><Block title="常见用法"><PillTabs size="xs" layoutId="agent-api-recipe" label="用法" active={recipe} onSelect={setRecipe} items={[...RECIPES, ...recipes].map((r) => ({ key: r.key, label: r.label }))} />{recipe === "latest" && (
          <><CodeBlock className="mb-3 mt-3" lang="bash" code={`# 第一次：保存响应头里的 ETag\n${curl} -i '${items}'\n# 之后最快每分钟一次，带上 ETag；返回 304 就是没变化\n${curl} -i -H 'If-None-Match: <上次的 ETag>' '${items}'`} /><p>需要往回翻页时，把 <Mono>page.nextCursor</Mono> 作为 cursor 传回去，翻到已经有的那条就停，不要每次把 7 天重翻一遍。</p></>
        )}{recipe === "sync" && (
          <><CodeBlock className="mb-3 mt-3" lang="bash" code={`# 第一次：分页拿全。保存第一页响应里的 cursor（每页都一样）\n${curl} '${base}/api/v1/selected/snapshot?fields=minimal&limit=500'\n# hasMore 为 true 就带上 nextPage 继续翻，直到翻完\n${curl} '${base}/api/v1/selected/snapshot?fields=minimal&limit=500&page=<上一页的 nextPage>'\n# 之后：原样传回 cursor，只拿新增、修改和撤选\n${curl} '${base}/api/v1/selected/changes?cursor=<第一页的 cursor>&limit=100'`} /><p>每页成功写进本地后再保存新的 cursor。cursor 是流水账水位，放多久都不会过期；返回 409 <Mono>snapshot_required</Mono> 时重新取一次快照，不会悄悄漏数据。</p></>
        )}{recipes.map((r) => recipe === r.key && <r.Body key={r.key} base={base} curl={curl} />)}</Block><Block title="出错了怎么办" id="agent-api-recovery"><dl className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 gap-y-2.5"><dt className="mono text-[13px] text-ink">400</dt><dd>参数不对：按 OpenAPI 和返回的 code 修正，不要自动换成更宽的查询。cursor 无效或滑出时间窗返回 invalid_cursor，从第一页重来。</dd><dt className="mono text-[13px] text-ink">409</dt><dd>snapshot_required：增量没法安全续上，重新取一次完整快照。</dd><dt className="mono text-[13px] text-ink">429</dt><dd>请求太密：按 Retry-After 等待，不要并发重试。</dd><dt className="mono text-[13px] text-ink">5xx</dt><dd>指数退避，先用上次成功的结果；公开服务不承诺 SLA。</dd>{AGENT_PARTS.flatMap((a) => a.apiErrors ?? []).map(([status, what]) => (
            <Fragment key={status}><dt className="mono text-[13px] text-ink">{status}</dt><dd>{what}</dd></Fragment>
          ))}</dl><p className="mt-4 text-[13px] text-ink-3">{`能匿名调用不等于所有用途都获许可${POLICY.terms.notes ? `：${POLICY.terms.notes.api}` : ""}，见`}<Link viewTransition to="/terms" className={link}>{POLICY.terms.name}</Link>。</p></Block></>
  );
}

export function CopyButton({ text, label = "复制", className = "" }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await copyText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className={`inline-flex h-7 items-center gap-1 rounded-mark border border-line bg-surface px-2 text-[12px] transition-colors ${copied ? "text-ok" : "text-ink-3 hover:border-line-strong hover:text-ink"} ${className}`}
      aria-label={copied ? "已复制" : label}
    ><span key={copied ? "ok" : "copy"} className={copied ? "anim-swap-in" : ""}>{copied ? <IconCheck size={14} /> : <IconCopy size={14} />}</span>{copied ? "已复制" : label}</button>
  );
}

export function CodeBlock({ code, lang, title, wrap = false, className = "my-4" }: { code: string; lang?: string; title?: string; wrap?: boolean; className?: string }) {
  return <div className={`overflow-hidden rounded-card border border-line bg-surface ${className}`}><div className="flex items-center justify-between border-b border-line-soft px-4 py-2"><span className="text-[12px] text-ink-4">{title ?? lang ?? ""}</span><CopyButton text={code} /></div><pre className={`mono bg-bg-sunk/60 px-4 py-4 text-[12.5px] leading-[1.75] text-ink-2 dark:bg-bg-muted/40 ${wrap ? "whitespace-pre-wrap break-words" : "overflow-x-auto"}`}><code>{code}</code></pre></div>;
}

export const AGENT_PARTS: readonly AgentPart[] = (await loadParts((m) => m.agent)).map(({ part }) => part);

export const TAG = AGENT_PARTS.find((p) => p.tag)?.tag ?? null;

export const GUIDE_CLIENTS = AGENT_PARTS.flatMap((p) => p.guideClients ?? []).join("、");

export function PanelHead({ label, title, children }: { label: string; title: string; children?: ReactNode }) {
  return <header><div className="mono text-[12px] uppercase tracking-[0.14em] text-ink-4">{label}</div><h2 className="mt-1.5 text-[22px] font-semibold leading-[1.35] text-ink">{title}</h2>{children && <p className="mt-2 text-[14.5px] leading-[1.8] text-ink-3">{children}</p>}</header>;
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="mt-7 space-y-8">{children}</ol>;
}

export function Step({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return <li className="relative grid grid-cols-[28px_minmax(0,1fr)] gap-x-3.5 before:absolute before:bottom-[-26px] before:left-[13.5px] before:top-9 before:w-px before:bg-line last:before:hidden"><span className="num grid size-7 place-items-center rounded-full bg-accent-soft text-[13px] font-semibold text-accent">{n}</span><div className="min-w-0 pt-[3px]"><h3 className="text-[15.5px] font-semibold leading-snug text-ink">{title}</h3>{children && <div className="mt-1.5 text-[14px] leading-[1.8] text-ink-2">{children}</div>}</div></li>;
}

export function Block({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return <section id={id} className="mt-10 scroll-mt-24 border-t border-line pt-6"><h3 className="mb-3 text-[16px] font-semibold text-ink">{title}</h3><div className="text-[14px] leading-[1.8] text-ink-2">{children}</div></section>;
}

export function Ask({ text }: { text: string }) {
  return <div className="mt-2.5 flex items-center gap-3 rounded-tile border border-line bg-surface py-2 pl-3.5 pr-2"><span className="min-w-0 flex-1 text-[14px] font-medium leading-snug text-ink">{text}</span><CopyButton text={text} className="shrink-0" /></div>;
}

export function Address({ url, label = "复制" }: { url: string; label?: string }) {
  return <div className="mt-2.5 flex items-center gap-2 rounded-tile border border-line bg-surface py-2 pl-3.5 pr-2"><code className="mono min-w-0 flex-1 truncate text-[12.5px] text-ink">{url}</code><CopyButton text={url} label={label} className="shrink-0" /></div>;
}

export function Tips({ items }: { items: Array<{ title: string; text: ReactNode }> }) {
  return (
    <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">{items.map((t, i) => (
        <li key={t.title} className="well rounded-panel p-4"><div className="mono text-[12px] text-ink-4">0{i + 1}</div><div className="mt-1 text-[14.5px] font-semibold text-ink">{t.title}</div><p className="mt-1 text-[13px] leading-[1.7] text-ink-3">{t.text}</p></li>
      ))}</ol>
  );
}

export function Callout({ tone = "accent", title, children, action }: { tone?: "accent" | "amber"; title: ReactNode; children: ReactNode; action?: ReactNode }) {
  const wash = tone === "amber" ? "border-amber/30 bg-amber-soft" : "border-accent/20 bg-accent-softer";
  const dot = tone === "amber" ? "bg-amber" : "bg-accent";
  return <div className={`rounded-card border px-4 py-3.5 sm:px-5 ${wash}`}><div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between"><div className="flex min-w-0 gap-2.5"><span className={`mt-[9px] size-1.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" /><div className="min-w-0 text-[13.5px] leading-[1.75] text-ink-2"><div className="font-semibold text-ink">{title}</div><div className="mt-0.5">{children}</div></div></div>{action && <div className="shrink-0 pl-4 sm:pl-0">{action}</div>}</div></div>;
}

export function Details({ items }: { items: Array<{ title: string; body: ReactNode }> }) {
  return (
    <div className="mt-10 border-b border-line">{items.map((it) => (
        <details key={it.title} className="disclosure group border-t border-line"><summary className="flex items-center justify-between gap-3 py-3.5 text-[14.5px] font-medium text-ink transition-colors hover:text-accent">{it.title}<IconChevronDown size={16} className="shrink-0 text-ink-4 transition-transform duration-200 group-open:rotate-180" /></summary><div className="pb-5 text-[14px] leading-[1.8] text-ink-2">{it.body}</div></details>
      ))}</div>
  );
}

export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-1.5">{items.map((it, i) => (
        <li key={i} className="flex gap-2.5"><span className="mt-[11px] size-1 shrink-0 rounded-full bg-ink-4" aria-hidden="true" /><span className="min-w-0">{it}</span></li>
      ))}</ul>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <code className="mono rounded-mark bg-bg-sunk px-1.5 py-0.5 text-[0.88em] text-ink">{children}</code>;
}

export function Table({ head, rows, minWidth = 560 }: { head: string[]; rows: Array<{ group: string } | ReactNode[]>; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-card border border-line bg-surface"><table className="w-full text-left text-[13.5px]" style={{ minWidth }}><thead className="bg-bg-sunk text-[12.5px] text-ink-3"><tr>{head.map((h) => <th key={h} className="px-3.5 py-2 font-medium">{h}</th>)}</tr></thead><tbody>{rows.map((r, i) =>
            "group" in r ? (
              <tr key={`g${i}`} className="border-t border-line"><td colSpan={head.length} className="bg-bg-sunk/40 px-3.5 pb-1.5 pt-3 text-[12px] font-semibold text-ink-3">{r.group}</td></tr>
            ) : (
              <tr key={i} className="border-t border-line-soft align-top">{r.map((c, j) => <td key={j} className="px-3.5 py-2.5">{c}</td>)}</tr>
            ),
          )}</tbody></table></div>
  );
}
