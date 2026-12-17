import { useLoaderData } from "react-router";
import { SITE, subjectAfter, withSubject } from "@aihot/site";
import type { Route } from "./+types/topics";
import type { TopicSummary, TopicsResponse } from "@aihot/contracts/site";
import { apiGet, cachedPage } from "../lib/api.server";
import { pageReuse } from "../lib/page-state";
import { breadcrumbLd, pageMeta, siteUrl } from "../lib/seo";
import { relativeTime } from "../lib/format";
import { IconChevronRight } from "../components/icons";
import { IntentLink } from "../components/ui";
import { BrandMark } from "../components/icons";
import { PhoneBar } from "../components/shell";
import type { Screen } from "../components/shell";

export const handle: Screen = { tab: "topics", home: "topics", name: "主题" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: { request: Request }) {
  return cachedPage(300, await apiGet<TopicsResponse>("/api/site/topics", { signal: request.signal }));
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return pageMeta({ title: SITE.topicsTitle, path: "/topics", image: "/og/pages/topics.png" });
  const { groups, topics } = loaderData;
  const by = groups.map((g) => g.name).join("、");
  const indexed = topics.filter((t) => t.indexable);
  const named = indexed.slice(0, 6).map((t) => t.name.split(" / ")[0]).join("、");
  const base = siteUrl();
  return pageMeta({
    title: SITE.topicsTitle,
    description: `按${by}${subjectAfter("追踪", "最新动态")}：${named ? `${named}等 ` : ""}${topics.length} 个主题，浏览最新动态与重要进展，持续更新。`,
    path: "/topics",
    image: "/og/pages/topics.png",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "@id": `${base}/topics#collection`,
        url: `${base}/topics`,
        name: withSubject("主题"),
        inLanguage: SITE.locale,
        isPartOf: { "@id": `${base}/#website` },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: indexed.length,
          itemListElement: indexed.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.name, url: `${base}/topics/${t.slug}` })),
        },
      },
      breadcrumbLd([{ name: SITE.name, path: "/" }, { name: "主题", path: "/topics" }]),
    ],
  });
}

function TopicCard({ t }: { t: TopicSummary }) {
  return (
    <IntentLink
      viewTransition
      to={`/topics/${t.slug}`}
      className="group flex items-center gap-3 py-4 transition-colors lg:h-full lg:flex-col lg:items-stretch lg:border-t lg:border-line-soft lg:py-5"
    >
      {t.brand && (
        <span className="flex shrink-0 lg:hidden"><BrandMark brand={t.brand} size={30} /></span>
      )}
      <span className="min-w-0 flex-1 lg:flex lg:flex-col">
        <span className="flex items-center gap-2.5 text-[16px] font-semibold leading-[1.5] text-ink transition-colors group-hover:text-accent">
          {t.brand && (
            <span className="hidden lg:flex"><BrandMark brand={t.brand} size={22} /></span>
          )}
          {t.name}
        </span>
        <span className="mt-1 line-clamp-1 text-[13px] leading-[1.6] text-ink-3 lg:mt-2 lg:line-clamp-2 lg:min-h-[52px]">
          {t.latest?.title ?? t.definition}
        </span>
        <span className="mt-2 flex items-center justify-between gap-3 text-[12px] text-ink-4 lg:mt-3">
          {t.latest ? <time dateTime={t.latest.at} suppressHydrationWarning>{relativeTime(t.latest.at)}</time> : <span>暂无更新</span>}
          <span className="shrink-0">
            {t.recent > 0 ? <>近 30 天 <span className="num font-semibold text-ink-3">{t.recent}</span> 条</> : "近 30 天暂无新动态"}
          </span>
        </span>
      </span>
      <IconChevronRight size={16} className="shrink-0 text-ink-4 lg:hidden" />
    </IntentLink>
  );
}

export default function TopicsPage() {
  const { groups, topics } = useLoaderData<typeof loader>();
  return (
    <div className="pb-10">
      <PhoneBar back={{ to: "/more", label: "我的" }} title="主题" />
      <header className="pb-2 pt-3 lg:pt-1">
        <h1 data-page-title="" className="page-title-sm">{subjectAfter("按主题看")}</h1>
        <p className="page-deck">{`按${groups.map((g) => g.name).join("、")}浏览 `}<span className="num">{topics.length}</span> 个主题，追踪最新动态与重要进展。</p>
      </header>
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`topics-${g.key}`} className="pt-8 first:pt-6">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line-soft pb-2">
            <h2 id={`topics-${g.key}`} className="section-title">{g.name}</h2>
            <p className="text-[12px] text-ink-4">{g.blurb}</p>
          </div>
          <ul className="divide-y divide-line-soft lg:grid lg:grid-cols-3 lg:gap-x-8 lg:divide-y-0 xl:grid-cols-4">
            {topics
              .filter((t) => t.group === g.key)
              .map((t) => (
                <li key={t.slug}><TopicCard t={t} /></li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
