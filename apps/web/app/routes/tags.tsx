import { useState } from "react";
import { Link, useLoaderData } from "react-router";
import type { Route } from "./+types/tags";
import type { InsightTag, InsightTagsResponse } from "@aihot/contracts/site";
import { cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { pageMeta } from "../lib/seo";
import { EmptyState, ReadingLayout } from "../components/ui/Page";
import { groupInsightTags, type InsightTagSection } from "../lib/insight-tag-groups";
import type { Screen } from "../components/shell/nav";

export const handle: Screen = { tab: "insights", name: "标签" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: Route.LoaderArgs) {
  const data = await loadOr404<InsightTagsResponse>("/api/site/tags", { signal: request.signal });
  return cachedPage(120, { data });
}

export function meta({ location }: Route.MetaArgs) {
  return pageMeta({ title: "标签 · 政策解读", description: "按部门、文件、群体浏览政策解读。", path: location.pathname });
}

const LONG_TAIL_THRESHOLD = 5;

function TagPill({ tag, count }: InsightTag) {
  const hot = count >= 10;
  return (
    <Link viewTransition to={`/tags/${encodeURIComponent(tag)}`} className={`rounded-full bg-bg-sunk px-2.5 py-1 text-[13px] transition-colors hover:bg-accent-soft hover:text-accent ${hot ? "font-semibold text-ink-2" : "text-ink-3"}`} >#{tag}<span className="num ml-1 text-[12px] text-ink-4">{count}</span></Link>
  );
}

function TagSectionView({ section }: { section: InsightTagSection }) {
  const [open, setOpen] = useState(false);
  const head = section.items.filter((t) => t.count >= LONG_TAIL_THRESHOLD);
  const tail = section.items.filter((t) => t.count < LONG_TAIL_THRESHOLD);
  return (
    <section className="border-t border-line-soft pt-4 first:border-t-0 first:pt-0">
      <h2 className="flex items-baseline gap-1.5 text-[12.5px] font-semibold text-ink-3">{section.title}<span className="num text-[11px] font-normal text-ink-4">{section.items.length}</span></h2>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {head.map((t) => <TagPill key={t.tag} {...t} />)}
        {open && tail.map((t) => <TagPill key={t.tag} {...t} />)}
      </div>
      {tail.length > 0 && (
        open ? (
          <button type="button" onClick={() => setOpen(false)} className="mt-2.5 text-[12px] font-medium text-ink-4 transition-colors hover:text-accent">收起长尾标签</button>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="mt-2.5 text-[12px] font-medium text-ink-3 transition-colors hover:text-accent">展开其余 <span className="num">{tail.length}</span> 个标签</button>
        )
      )}
    </section>
  );
}

export default function TagsIndex() {
  const { data } = useLoaderData<typeof loader>();
  return (
    <ReadingLayout><header className="mb-5"><nav className="mb-2 flex items-center gap-2 text-[12.5px] text-ink-4"><Link viewTransition to="/insights" className="transition-colors hover:text-accent">政策解读</Link><span aria-hidden="true">·</span><span>标签</span></nav><h1 className="text-[24px] font-semibold leading-[1.3] text-ink lg:text-[28px]">标签</h1><p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">按涉及的群体、机构与主题，浏览相关解读。</p></header>{data.items.length === 0 ? (
        <EmptyState title="暂无标签">解读生成后会带上主体标签，汇总在这里。</EmptyState>
      ) : (
        <div className="space-y-5">{groupInsightTags(data.items).map((section) => (
          <TagSectionView key={section.kind} section={section} />
        ))}</div>
      )}</ReadingLayout>
  );
}
