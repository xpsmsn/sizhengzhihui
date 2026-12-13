// Feed filters: the channel and category choice (a row of tabs on desktop, a sheet behind the bar's filter
// button on phones), the phone bar of 精选 and 全部, and search. The tab row is fixed: 全部 plus the four
// 岗位频道 (CATEGORY_GROUPS), identical on 精选 and 全部动态; exact single categories live in the sheet.
import { useEffect, useRef, useState } from "react";
import { Form, Link, useNavigation, useSearchParams } from "react-router";
import { CATEGORY_GROUPS, CATEGORY_KEYS, CATEGORY_LABELS, CHANNEL_LABELS, groupKeyOf, type CategoryKey, type ChannelKey } from "@aihot/contracts/taxonomy";
import { SITE } from "@aihot/site";
import { IconCheck, IconClose, IconFilter, IconSearch } from "../../components/icons";
import { PillTabs } from "../../components/ui/Controls";
import { Sheet } from "../../components/ui/overlays";
import { Wordmark } from "@aihot/site/brand/Logo.tsx";
import { BarButton, PhoneBar } from "../../components/shell/PhoneBar";
import { openSearch } from "../../components/ui/overlays";

export type CategoryFilter = CategoryKey | readonly CategoryKey[] | null;

function hrefWith(base: string, params: URLSearchParams, patch: Record<string, string | null>) {
  const sp = new URLSearchParams(params);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "") sp.delete(k);
    else sp.set(k, v);
  }
  sp.delete("page");
  sp.delete("cursor");
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}

function categoryList(category: CategoryFilter): readonly CategoryKey[] {
  if (category == null) return [];
  return typeof category === "string" ? [category] : category;
}

export function categoryParam(category: CategoryFilter): string | null {
  const keys = categoryList(category);
  return keys.length ? keys.join(",") : null;
}

function categoryLabel(category: CategoryFilter): string {
  const keys = categoryList(category);
  const g = groupKeyOf(keys);
  if (g) return CATEGORY_GROUPS.find((x) => x.key === g)!.label;
  return keys.map((k) => CATEGORY_LABELS[k]).join("、");
}

function filterKey(category: CategoryFilter, channel: ChannelKey): string {
  if (channel === "firstParty") return "firstParty";
  const keys = categoryList(category);
  if (keys.length === 0) return "all";
  const g = groupKeyOf(keys);
  return g ? `g:${g}` : `c:${keys[0]}`;
}

function groupOptions(base: string, params: URLSearchParams, noneLabel: string) {
  return [
    { key: "all", label: noneLabel, to: hrefWith(base, params, { category: null, channel: null }) },
    ...CATEGORY_GROUPS.map((g) => ({ key: `g:${g.key}`, label: g.label, to: hrefWith(base, params, { category: g.categories.join(","), channel: null }) })),
  ];
}

function exactOptions(base: string, params: URLSearchParams) {
  return CATEGORY_KEYS.map((k) => ({ key: `c:${k}`, label: CATEGORY_LABELS[k], to: hrefWith(base, params, { category: k, channel: null }) }));
}

export function CategoryTabs({ base, category, channel = "all", layoutId, className = "" }: { base: string; category: CategoryFilter; channel?: ChannelKey; layoutId: string; className?: string }) {
  const [params] = useSearchParams();
  const active = filterKey(category, channel);
  return <PillTabs items={groupOptions(base, params, "全部").map(o => ({ ...o, prefetch: 'intent' as const }))} active={active} layoutId={layoutId} label="筛选" className={className} />;
}

const SCORE_OPTIONS = [
  { key: "all", label: "全部", minScore: null as string | null },
  { key: "60", label: "60分以上", minScore: "60" },
  { key: "70", label: "70分以上", minScore: "70" },
  { key: "80", label: "80分以上", minScore: "80" },
];

/** 质量门槛开关：按 AI 评分过滤低分动态，保留其他筛选，读路径不触发模型。 */
export function ScoreTabs({ base, minScore }: { base: "/" | "/all"; minScore: number | null | undefined }) {
  const [params] = useSearchParams();
  const active = minScore == null ? "all" : String(minScore);
  const items = SCORE_OPTIONS.map((o) => ({
    key: o.key, label: o.label,
    to: hrefWith(base, params, { minScore: o.minScore }),
    prefetch: "intent" as const,
  }));
  return <PillTabs items={items} active={active} layoutId="score-tabs" label="质量筛选" size="sm" />;
}

/**
 * The phone bar of 精选 and 全部: the brand, the 精选 | 全部 switch (a filter in use carries over), and
 * buttons for the filter sheet and search.
 */
export function FeedBar({ base, category, channel }: { base: "/" | "/all"; category: CategoryFilter; channel: ChannelKey }) {
  const [params] = useSearchParams();
  const [sheet, setSheet] = useState(false);
  const scope = (to: string) => hrefWith(to, params, { q: null, tab: null, search: null });
  const filtered = filterKey(category, channel) !== "all";
  return (
    <><PhoneBar leading={
          <Link to="/" aria-label={`${SITE.name} 首页`} className="flex h-11 items-center pl-2.5 pr-2 text-ink">
            <Wordmark size={17} />
          </Link>
        } center={
          <PillTabs
            size="sm"
            layoutId="feed-scope"
            label="看精选或全部"
            active={base === "/" ? "featured" : "all"}
            items={[
              { key: "featured", label: "精选", to: scope("/"), resetScroll: true, prefetch: 'intent' },
              { key: "all", label: "全部", to: scope("/all"), resetScroll: true, prefetch: 'intent' },
            ]}
          />
        } actions={
          <>
            <BarButton label={filtered ? "筛选（已选）" : "筛选"} on={filtered} onClick={() => setSheet(true)}>
              <IconFilter size={21} />
              {filtered && <span aria-hidden="true" className="absolute right-[9px] top-[9px] size-[7px] rounded-full bg-accent ring-2 ring-bg" />}
            </BarButton>
            <SearchButton />
          </>
        } /><FilterSheet open={sheet} onClose={() => setSheet(false)} base={base} active={filterKey(category, channel)} /></>
  );
}

function FilterSheet({ open, onClose, base, active }: { open: boolean; onClose: () => void; base: string; active: string }) {
  const [params] = useSearchParams();
  const row = (o: { key: string; label: string; to: string }) => {
    const on = o.key === active;
    return <li key={o.key}><Link to={o.to} onClick={onClose} aria-current={on ? "true" : undefined} className={`-mx-2 flex h-12 items-center justify-between rounded-tile px-2 text-[16px] transition-colors active:bg-bg-sunk ${on ? "font-semibold text-accent" : "text-ink"}`} >{o.label}{on && <IconCheck size={19} strokeWidth={2.2} />}</Link></li>;
  };
  return <Sheet open={open} onClose={onClose} title="筛选"><ul className="mx-4 divide-y divide-line-soft">{groupOptions(base, params, "不限").map(row)}</ul><p className="px-2 pb-1 pt-4 text-[12px] text-ink-4">按类目细分</p><ul className="mx-4 divide-y divide-line-soft">{exactOptions(base, params).map(row)}</ul></Sheet>;
}

export function ActiveFilters({ base, category, channel, tag }: { base: string; category: CategoryFilter; channel: ChannelKey; tag: string | null }) {
  const [params] = useSearchParams();
  const label = channel === "firstParty" ? CHANNEL_LABELS.firstParty : categoryList(category).length ? categoryLabel(category) : null;
  if (!label && !tag) return null;
  const chip = "inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-accent-soft pl-3 pr-2 text-[13px] font-medium text-accent transition-opacity active:opacity-60";
  return (
    <div className="flex flex-wrap gap-2 pb-3 pt-1 lg:hidden">{label && (
        <Link to={hrefWith(base, params, { category: null, channel: null })} aria-label={`取消筛选：${label}`} className={chip}>只看{label}<IconClose size={14} strokeWidth={2} /></Link>
      )}{tag && (
        <Link to={hrefWith(base, params, { tag: null })} aria-label={`取消标签：${tag}`} className={chip}><span className="truncate">#{tag}</span><IconClose size={14} strokeWidth={2} className="shrink-0" /></Link>
      )}</div>
  );
}

function SearchButton() {
  return <BarButton label="搜索" onClick={(event) => openSearch("", event.currentTarget)}><IconSearch size={21} /></BarButton>;
}

function useSlashFocus(ref: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable)) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
}

export function SearchField({ defaultValue = "", keep = {} }: { defaultValue?: string; keep?: Record<string, string | null> }) {
  const [value, setValue] = useState(defaultValue);
  const navigation = useNavigation();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setValue(defaultValue), [defaultValue]);
  useSlashFocus(inputRef);
  const searching = navigation.state === "loading" && navigation.location?.pathname === "/all" && !!new URLSearchParams(navigation.location.search).get("q");
  const hidden = Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null));
  return (
    <Form method="get" action="/all" role="search" className="group relative w-full shrink-0 lg:w-60">{hidden}<label htmlFor="site-search" className="sr-only">搜索标题、摘要与正文</label><IconSearch size={16} className={`pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 transition-colors ${searching ? "text-accent" : "text-ink-4 group-focus-within:text-ink-3"}`} /><input ref={inputRef} id="site-search" name="q" value={value} onChange={(e) => setValue(e.target.value)} placeholder="搜索标题、摘要…" maxLength={200} autoComplete="off" className="h-[42px] w-full rounded-full bg-bg-sunk pl-10 pr-10 text-[14px] text-ink outline-none ring-1 ring-inset ring-line-soft transition-[background-color,box-shadow] placeholder:text-ink-4 hover:ring-line-strong focus:bg-surface focus:shadow-[0_0_0_3px_var(--accent-soft)] focus:ring-accent dark:bg-bg-muted/60 dark:focus:bg-surface" />{value ? (
        <button type="button" aria-label="清空" onClick={() => {
            setValue("");
            inputRef.current?.focus();
          }} className="absolute right-3 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-ink-4 after:absolute after:-inset-[10px] after:content-[''] transition-colors hover:bg-bg-sunk hover:text-ink" ><IconClose size={13} /></button>
      ) : (
        <kbd className="mono pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-mark border border-line-strong bg-surface px-1.5 text-[12px] leading-4 text-ink-4 lg:block">/</kbd>
      )}</Form>
  );
}
