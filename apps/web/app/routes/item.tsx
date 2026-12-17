import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Await, Link, isRouteErrorResponse, useAsyncError, useLoaderData, useNavigate, useRevalidator, type ClientLoaderFunctionArgs } from "react-router";
import type { Route } from "./+types/item";
import { type FeedItemSummary, type SiteItemDetail } from "@aihot/contracts/site";
import { ITEM_COPY, SITE } from "@aihot/site";
import { CATEGORY_LABELS } from "@aihot/contracts/taxonomy";
import { shareFile, titleSimilar } from "@aihot/industry/merge";
import { cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-state";
import { articleLd, breadcrumbLd, pageMeta, siteUrl, titled } from "../lib/seo";
import { fullDateTime, relativeTime } from "../lib/format";
import { markRead } from "../lib/local-state";
import { SameEventBadge, SelectedBadge, keepShortBookTitles } from "../components/ui";
import { TagLink } from "../components/ui";
import { Menu, MenuItem, PillTabs } from "../components/ui";
import { ArticleLayout, RailSection } from "../components/ui";
import { GroupButton, GroupSources, StarButton } from "../features/feed";
import { StoryFollowups } from "../features/item";
import { MediaGallery, QuotedPost } from "../features/item";
import { ArticleBody, takePreview } from "../features/item";
import { ActionsSheet, ReaderToolbar, type ActionRow } from "../features/item";
import { OutlineSheet, scrollToAnchor } from "../components/ui/overlays";
import { IconArrowLeft, IconCopy, IconDownload, IconImage, IconMenu, IconMore, IconShare } from "../components/icons";
import { BarButton, PhoneBar } from "../components/shell";
import { isPhone, type Screen } from "../components/shell";
import { ContinueCard } from "../features/item";
import { LegalNote, OriginalNotice, ReadingDigest, ReadingHead } from "../features/item";

export const handle: Screen = { home: "featured", toolbar: true };
export { pageHeaders as headers } from "../lib/api.server";

const PosterSheet = lazy(() => import("../features/poster"));

export async function loader({ params, request }: Route.LoaderArgs) {
  const item = await loadOr404<SiteItemDetail>(`/api/site/items/${encodeURIComponent(params.id)}`, { signal: request.signal });
  return cachedPage(600, { item });
}

type Preview = { item: null; preview: FeedItemSummary; detail: Promise<{ item: SiteItemDetail }> };

/**
 * Phones: an article tapped in a list opens at once with what the card showed (title, summary, reason),
 * while its full text loads. Opened any other way, or on desktop, the page waits for its data as usual.
 */
const reuse = pageReuse<typeof loader>();
export const { shouldRevalidate } = reuse;
export async function clientLoader(args: ClientLoaderFunctionArgs) {
  const { params } = args;
  const preview = isPhone() && params.id ? takePreview(params.id) : null;
  if (!preview) return reuse.clientLoader(args);
  return { item: null, preview, detail: reuse.clientLoader(args) } satisfies Preview;
}
clientLoader.hydrate = true as const;

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: titled("内容不存在") }, { name: "robots", content: "noindex" }];
  const { item } = loaderData;
  if (!item) return [{ title: titled(loaderData.preview.title) }];
  return pageMeta({
    title: item.title,
    description: item.summary ?? undefined,
    path: `/items/${item.id}`,
    image: `/og/items/${item.id}.png`,
    type: "article",
    noindex: !item.indexable,
    jsonLd: [
      articleLd({ path: `/items/${item.id}`, headline: item.title, description: item.summary, publishedAt: item.publishedAt, basedOn: item.links.original }),
      breadcrumbLd([
        { name: SITE.name, path: "/" },
        { name: item.selected ? "精选" : "全部动态", path: item.selected ? "/" : "/all" },
        { name: item.title, path: `/items/${item.id}` },
      ]),
    ],
  });
}

function ReadingProgress() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (ref.current) ref.current.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0})`;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);
  return <div ref={ref} aria-hidden="true" className="fixed inset-x-0 top-0 z-50 h-[2px] origin-left scale-x-0 bg-accent transition-transform duration-150 ease-out" />;
}

function jumpTo(e: React.MouseEvent, id: string) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!document.getElementById(id)) return;
  e.preventDefault();
  scrollToAnchor(id);
}

function inWeChat(): boolean {
  return typeof navigator !== "undefined" && /MicroMessenger/i.test(navigator.userAgent);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

async function shareOrCopy(item: Pick<SiteItemDetail, "id" | "title">): Promise<"shared" | "copied" | null> {
  const url = `${siteUrl()}/items/${item.id}`;
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ title: item.title, url });
      return "shared";
    }
    await navigator.clipboard.writeText(`${item.title}\n${url}`);
    return "copied";
  } catch {
    return null;
  }
}

function useToast(): [string | null, (text: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1600);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast];
}

function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return <div role="status" className="fixed bottom-[calc(80px+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-[13px] text-bg shadow-[var(--shadow-pop)] lg:bottom-8">{text}</div>;
}

export default function ItemPage() {
  const data = useLoaderData<typeof clientLoader>() as { item: SiteItemDetail } | Preview;
  if (data.item) return <ItemView key={`${data.item.id}:${data.item.bodyLanguage}`} item={data.item} />;
  return <Suspense fallback={<ItemPreview preview={data.preview} />}><Await resolve={data.detail} errorElement={<ItemGone />}>{(loaded) => <ItemView key={`${loaded.item.id}:${loaded.item.bodyLanguage}`} item={loaded.item} />}</Await></Suspense>;
}

function ItemPreview({ preview }: { preview: FeedItemSummary }) {
  const [toast, setToast] = useToast();
  const isX = preview.channel === "x" && !!preview.x;
  const shownAt = preview.publishedAt ?? preview.timelineAt;
  return (
    <div className="mx-auto max-w-[var(--page-max-reading)] pb-8"><PhoneBar back={{ to: preview.selected ? "/" : "/all", label: preview.selected ? "精选" : "全部" }} title={isX ? preview.x!.authorName : preview.title} /><article className="pb-6 pt-3" aria-busy="true"><div className="mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-ink-3"><span className="font-semibold text-ink-2">{isX ? preview.x!.authorName : preview.source.name}</span>{isX && <span>· @{preview.x!.handle} · X</span>}<span>·</span>{!preview.publishedAt && <span>收录于</span>}<time dateTime={shownAt} className="mono">{fullDateTime(shownAt)}</time>{preview.selected && <span className="ml-1">{preview.sameEvent ? <SameEventBadge /> : <SelectedBadge />}</span>}</div>{!isX && <h1 data-page-title="" className="reading-title">{keepShortBookTitles(preview.title)}</h1>}{preview.summary && (
          <section className={isX ? "mt-4" : "mt-7"}><div className="mb-2 text-[12px] font-semibold text-accent">{isX && preview.summary.replace(/\s+/g, " ").trim() === preview.title ? "原文" : "AI 导读"}</div><p className="text-[18px] leading-[1.7] text-ink">{preview.summary}</p></section>
        )}{preview.reason && (
          <section className="mt-6 border-t border-line pt-4"><div className="mb-1 text-[12px] font-semibold text-ink-3">{ITEM_COPY.reasonLabel}</div><p className="text-[15px] leading-[1.75] text-ink-2">{preview.reason}</p></section>
        )}<div className="mt-9 space-y-3 border-t border-line pt-6" aria-hidden="true">{[92, 100, 96, 88, 98, 64].map((w, i) => (
            <div key={i} className="skeleton h-4" style={{ width: `${w}%` }} />
          ))}</div></article><ReaderToolbar item={preview} onShare={async () => {
          if ((await shareOrCopy(preview)) === "copied") setToast("链接已复制");
        }} /><Toast text={toast} /></div>
  );
}

function ItemGone() {
  const error = useAsyncError();
  const revalidator = useRevalidator();
  const gone = isRouteErrorResponse(error) && error.status === 404;
  return (
    <div className="mx-auto max-w-sm pb-8"><PhoneBar back={{ to: "/", label: "精选" }} /><div className="py-24 text-center"><div className="text-[20px] font-bold text-ink">{gone ? "这里没有内容" : "暂时无法加载"}</div><p className="mt-2 text-[13.5px] leading-relaxed text-ink-3">{gone ? "这篇内容不存在，或已不再公开。" : "服务暂时繁忙，请稍后再试。"}</p>{!gone && (
          <button type="button" onClick={() => void revalidator.revalidate()} className="mt-6 h-11 rounded-full border border-line-strong bg-surface px-5 text-[14px] font-medium text-ink-2 active:bg-bg-sunk">重试</button>
        )}</div></div>
  );
}

function ItemView({ item }: { item: SiteItemDetail }) {
  const navigate = useNavigate();
  const hasTranslation = item.hasTranslation;
  const lang = item.bodyLanguage;
  const [posterRequested, setPosterRequested] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [toast, setToast] = useToast();
  useEffect(() => { markRead(item.id); }, [item.id]);
  const closePoster = useCallback(() => setPosterOpen(false), []);
  const openPoster = () => {
    setPosterRequested(true);
    setPosterOpen(true);
  };
  const share = async () => {
    const r = await shareOrCopy(item);
    if (r === "copied") setToast("链接已复制");
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${siteUrl()}/items/${item.id}`);
      setToast("链接已复制");
    } catch {
    }
  };
  const copyMarkdown = async () => {
    try {
      const res = await fetch(`/items/${item.id}/markdown`);
      if (!res.ok) throw new Error(String(res.status));
      await navigator.clipboard.writeText(await res.text());
      setToast("Markdown 已复制");
    } catch {
      setToast("复制失败，请在浏览器中打开后导出");
    }
  };
  const copyOriginal = async () => {
    try {
      await navigator.clipboard.writeText(item.links.original);
      setToast("原文链接已复制");
    } catch {
      setToast("复制失败，请长按上方链接复制");
    }
  };
  const bodyHtml = lang === "zh" ? (item.body?.zh ?? item.body?.original) : (item.body?.original ?? item.body?.zh);
  const bodyLabel = !item.body ? null : lang === "zh" && item.body.zhKind === "translation" ? "正文 · AI 翻译" : lang === "original" && hasTranslation ? "正文 · 原文" : "正文";
  const isX = item.channel === "x" && !!item.x;
  const shownAt = item.publishedAt ?? item.discoveredAt;
  const timeLabel = item.publishedAt ? "发布时间" : "收录时间";
  const summaryOnly = item.readingMode === "summary-only";
  const showOutline = item.outline.length >= 3;
  const originalLabel = isX ? "在 X 查看原推" : "打开原文";
  const fullText = item.reading.mode === "full-text";
  const related = item.relatedStories.filter((s) => s.publicId !== item.story?.publicId);
  // 主题已经在上面单列，标签里同名的再列一遍会让读者以为是两个东西。
  const topicNames = new Set(item.topics.map((t) => t.name));
  const categoryLabel = item.category ? CATEGORY_LABELS[item.category] : null;
  const railTags = item.tags.filter((t) => t !== "其他" && t !== categoryLabel && !topicNames.has(t));
  // 推荐位只留不同事件：同文件、同题或高度相似的稿子并成一条，避免同一件事在侧栏重复出现。
  const distinctRecommendations = item.recommendations.filter((r, i, all) =>
    !titleSimilar(r.title, item.title) && !shareFile(r.title, item.title)
    && all.findIndex((x) => x.id === r.id) === i
    && !all.slice(0, i).some((x) => titleSimilar(x.title, r.title) || shareFile(x.title, r.title)),
  ).slice(0, 5);
  const back = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate(item.selected ? "/" : "/all");
  };
  const backButton = (
    <button type="button" onClick={back} className="-ml-1.5 inline-flex h-8 items-center gap-1.5 rounded-full px-1.5 text-[13px] text-ink-3 transition-colors hover:text-ink"><IconArrowLeft size={16} /> 返回</button>
  );
  const moreMenu = (
    <Menu label="更多操作" triggerClassName="h-8 gap-1 rounded-control border border-line px-2.5 text-[12.5px] font-medium" trigger={<><IconMenu size={15} /><span>更多</span></>}>{(close) => (
        <><MenuItem icon={<IconShare size={15} />} onSelect={() => { close(); void share(); }}>分享链接</MenuItem><MenuItem icon={<IconImage size={15} />} onSelect={() => { close(); openPoster(); }}>生成分享海报</MenuItem><MenuItem icon={<IconCopy size={15} />} onSelect={() => { close(); void copyLink(); }}>复制链接</MenuItem>{item.markdownAvailable &&
            (inWeChat() ? (
              <MenuItem icon={<IconDownload size={15} />} onSelect={() => { close(); void copyMarkdown(); }}>复制 Markdown</MenuItem>
            ) : (
              <MenuItem icon={<IconDownload size={15} />} href={`/items/${item.id}/markdown`} download onSelect={close}>导出 Markdown</MenuItem>
            ))}</>
      )}</Menu>
  );
  const phoneActions: ActionRow[] = [
    { key: "poster", label: "生成分享海报", icon: <IconImage size={20} />, onSelect: openPoster },
    { key: "copy", label: "复制链接", icon: <IconCopy size={20} />, onSelect: () => void copyLink() },
    ...(item.markdownAvailable
      ? [inWeChat()
        ? { key: "markdown", label: "复制 Markdown", icon: <IconDownload size={20} />, onSelect: () => void copyMarkdown() }
        : { key: "markdown", label: "导出 Markdown", icon: <IconDownload size={20} />, href: `/items/${item.id}/markdown`, download: true }]
      : []),
  ];
  const actions = (
    <div className="flex items-center gap-2"><StarButton item={item} size={32} label />{moreMenu}</div>
  );
  const verdict = item.selected && (
    <div className="flex items-center gap-2">{item.sameEvent ? <SameEventBadge /> : <SelectedBadge />}</div>
  );
  const facts = (
    <RailSection title="来源"><div className="text-[14px] font-semibold leading-snug text-ink">{isX ? item.x!.authorName : item.source.name}</div><div className="mt-1 text-[12.5px] leading-relaxed text-ink-3">{isX ? `@${item.x!.handle} · X` : item.author ?? hostOf(item.links.original)}</div><div className="mt-3 text-[12px] text-ink-4">{timeLabel}</div><time dateTime={shownAt} className="mono mt-0.5 block text-[12.5px] text-ink-2">{fullDateTime(shownAt)}</time><div className="mt-0.5 text-[12px] text-ink-4" suppressHydrationWarning>{relativeTime(shownAt)}</div></RailSection>
  );
  const outline = showOutline && (
    <RailSection title="本文目录"><nav aria-label="本文目录"><ol className="-ml-px space-y-0.5 border-l border-line">{item.outline.map((o) => (
            <li key={o.id}><a href={`#${o.id}`} onClick={(e) => jumpTo(e, o.id)} className={`-ml-px block border-l border-transparent py-1 text-[12.5px] leading-snug text-ink-3 transition-colors hover:border-accent hover:text-ink ${o.level > 2 ? "pl-5" : "pl-3"}`}>{o.text}</a></li>
          ))}</ol></nav></RailSection>
  );
  const notes = (
    <>{item.reason && !summaryOnly ? (
        <RailSection title={ITEM_COPY.reasonLabel}>{verdict && <div className="mb-3">{verdict}</div>}<p className="text-[13.5px] leading-[1.8] text-ink-2">{item.reason}</p></RailSection>
      ) : (
        verdict && <RailSection title="判断依据">{verdict}</RailSection>
      )}{item.topics.length > 0 && (
        <RailSection title="主题"><div className="flex flex-wrap gap-1.5">{item.topics.map((t) => (
              <Link viewTransition key={t.slug} to={`/topics/${t.slug}`} className="chip">{t.name}</Link>
            ))}</div></RailSection>
      )}{railTags.length > 0 && (
        <RailSection title="标签"><div className="flex flex-wrap gap-1.5">{railTags.slice(0, 8).map((t) => (
              <TagLink key={t} tag={t} />
            ))}</div></RailSection>
      )}</>
  );
  const recommendations = distinctRecommendations.length > 0 && (
    <RailSection title="同主题推荐"><ul className="space-y-3">{distinctRecommendations.map((r) => (
          <li key={r.id}><Link viewTransition to={`/items/${r.id}`} className="group block"><div className="line-clamp-2 text-[13px] font-medium leading-snug text-ink-2 transition-colors group-hover:text-accent">{r.title}</div><div className="mt-1 text-[11.5px] text-ink-4">{r.sourceName}</div></Link></li>
        ))}</ul></RailSection>
  );
  return (
    <div className="mx-auto max-w-[var(--page-max-reading)] pb-8">{item.body && <ReadingProgress />}{/* Phones: back to where the reader came from, the title once it has scrolled away, more actions. */}<PhoneBar back={{ to: item.selected ? "/" : "/all", label: item.selected ? "精选" : "全部" }} title={isX ? item.x!.authorName : item.title} actions={
          <BarButton label="更多操作" onClick={() => setActionsOpen(true)}>
            <IconMore size={22} />
          </BarButton>
        } />{/* The text on the page in one column; back and the facts in the left rail, actions and notes in the right. */}<ArticleLayout left={
          <>
            {backButton}
            {facts}
            {outline}
          </>
        } right={
          <>
            {actions}
            {notes}
            {recommendations}
            <div className="space-y-8 2xl:hidden">{outline}</div>
          </>
        } >{/* Between lg and 2xl the left rail is hidden: 返回 stays at the top while reading, as on the original site. */}<div className="sticky top-0 z-20 -mx-2 hidden bg-bg/95 px-2 py-1.5 backdrop-blur lg:block 2xl:hidden">{backButton}</div><article className="pb-6 pt-3 lg:pt-2 2xl:pt-1"><ReadingHead item={item} />{item.reason && !summaryOnly && (
            <section className="mt-6 border-t border-line pt-4 lg:hidden"><div className="mb-1 text-[12px] font-semibold text-ink-3">{ITEM_COPY.reasonLabel}</div><p className="text-[15px] leading-[1.75] text-ink-2">{item.reason}</p></section>
          )}{item.sameEvent && (
            <p className="mt-5 text-[13px] leading-relaxed text-ink-4">同一新闻，精选展示<Link viewTransition to={`/items/${item.sameEvent.id}`} className="text-ink-3 transition-colors hover:text-accent">《{item.sameEvent.title}》</Link></p>
          )}{item.group && item.group.reportCount > 1 && (
            <div className="mt-5"><div className="hidden lg:block"><GroupSources group={item.group} parentId={item.id} /></div><GroupButton group={item.group} parentId={item.id} /></div>
          )}{summaryOnly && <p className="mt-7 rounded-control bg-bg-sunk px-4 py-3 text-[13.5px] leading-relaxed text-ink-3">应来源方要求，这里只提供摘要与原文入口。完整内容请阅读原文。</p>}{/* The middle of the page: a reading (key points and one quoted line) where there is one,
              otherwise what the original itself says about the document — its number, its length,
              its headings and an opening quote. */}{item.insight ? (
            <div className="mt-8"><ReadingDigest insight={item.insight} title={item.title} sourceName={item.source.name} /></div>
          ) : (
            !item.body && item.original && (
              <div className="mt-8"><OriginalNotice original={item.original} sourceName={item.source.name} /></div>
            )
          )}{item.body && bodyHtml && (
            <section className="mt-9 border-t border-line pt-4 xl:mt-10"><div className="mb-6 flex items-center justify-between gap-3"><span className="text-[12px] text-ink-4">{bodyLabel}</span>{hasTranslation && (
                  <PillTabs size="xs" layoutId="item-body-lang" label="正文语言" active={lang} items={[
                      { key: "zh", label: "中文", prefetch: "intent", replace: true, to: `/items/${item.id}` },
                      { key: "original", label: "原文", prefetch: "intent", replace: true, to: `/items/${item.id}/original` },
                    ]} />
                )}</div>{hasTranslation && lang === "zh" && !item.body.complete && (
                <p className="mb-5 rounded-control bg-bg-sunk px-3 py-2 text-[13px] text-ink-3">译文尚不完整，完整内容请切换到原文。</p>
              )}<ArticleBody html={bodyHtml} /></section>
          )}{isX && item.x!.media.length > 0 && <MediaGallery media={item.x!.media} postUrl={item.links.original} />}{isX && item.x!.quoted?.text && <QuotedPost quoted={item.x!.quoted} original={lang === "original"} />}{/* The page's one way out. A page that shows the whole original has its link under the
              title instead, and needs no card here. */}{!fullText && (
            <ContinueCard
              url={item.links.original}
              label={originalLabel}
              endMark={item.insight ? ITEM_COPY.reading.endMark : ITEM_COPY.reading.endMarkExcerpt}
              lead={isX
                ? "以上是这条内容的提要。完整内容请到原推查看。"
                : "以上要点帮助你快速了解内容。完整内容请前往原文阅读——本站不保存、不展示原文全文。"}
              onCopy={() => void copyOriginal()}
              fallback={item.group && item.group.additionalSourceCount > 0 ? (
                <>跳转失败？可复制上方链接到浏览器打开；也可以查看同一事件的其他来源报道：另有 {item.group.additionalSourceCount} 家信源报道。</>
              ) : (
                <>跳转失败？可复制上方链接到浏览器打开。</>
              )}
            />
          )}<LegalNote
            sourceName={isX ? item.x!.authorName : item.source.name}
            author={item.author}
            publishedAt={item.publishedAt ? fullDateTime(item.publishedAt) : null}
          />{(item.topics.length > 0 || railTags.length > 0) && (
            <div className="mt-4 flex flex-wrap gap-1.5 lg:hidden">{item.topics.map((t) => (
                <Link viewTransition key={t.slug} to={`/topics/${t.slug}`} className="chip">{t.name}</Link>
              ))}{railTags.slice(0, 6).map((t) => (
                <TagLink key={t} tag={t} />
              ))}</div>
          )}{item.story && <StoryFollowups story={item.story} currentId={item.id} />}{related.length > 0 && (
            <section className="mt-8"><h2 className="mb-2 text-[14px] font-semibold text-ink">相关事件</h2><ul className="divide-y divide-line-soft">{related.map((s) => (
                  <li key={s.publicId}><Link viewTransition to={`/story/${s.publicId}`} className="block py-2.5 text-[14px] text-ink-2 hover:text-accent">{s.title}</Link></li>
                ))}</ul></section>
          )}</article></ArticleLayout><ReaderToolbar
        item={item}
        onOutline={showOutline ? () => setOutlineOpen(true) : undefined}
        onShare={() => void share()}
      />{showOutline && <OutlineSheet open={outlineOpen} onClose={() => setOutlineOpen(false)} outline={item.outline} />}<ActionsSheet open={actionsOpen} onClose={() => setActionsOpen(false)} rows={phoneActions} />{posterRequested && (
        <Suspense fallback={null}><PosterSheet id={item.id} title={item.title} open={posterOpen} onClose={closePoster} /></Suspense>
      )}<Toast text={toast} /></div>
  );
}
