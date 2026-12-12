import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, UNSAFE_DataRouterContext, UNSAFE_FrameworkContext, useHref, useLocation, type LinkProps } from "react-router";
import { IconChevronRight } from "../icons";
import { hasFreshPage } from "../../lib/page-reuse";

/**
 * The reading template, one of the site's two page widths (the other is the full-width feeds and
 * boards): a main column and an aside (300px, 340px on wide screens) in a container that fills a 16:9
 * screen and centres on wider ones (--page-max-reading); long text keeps its own reading measure
 * inside the main column.
 * On phones the aside follows the main column.
 */
export function ReadingLayout({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="mx-auto grid max-w-[var(--page-max-reading)] gap-8 pb-14 pt-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10 lg:pt-0 2xl:grid-cols-[minmax(0,1fr)_340px]"><div className="min-w-0">{children}</div>{aside && <aside className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start">{aside}</aside>}</div>;
}

/**
 * Long reads (articles, terms, privacy): no sheet, the text sits on the page in a column of at most
 * 760px, the width Chinese magazines and news sites use (680–730px at 16–17px, about 42 characters a
 * line). From 2xl a rail on each side (the piece's facts left, notes right) keeps the page filling a
 * 16:9 screen with the column in the middle; from lg only the right rail shows, beside the centred
 * column; phones read one column.
 */
export function ArticleLayout({ children, left, right }: { children: ReactNode; left?: ReactNode; right?: ReactNode }) {
  return <div className="mx-auto grid max-w-[var(--page-max-reading)] grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_240px] lg:gap-x-12 2xl:grid-cols-[minmax(200px,1fr)_minmax(0,760px)_minmax(200px,1fr)] 2xl:gap-x-12"><aside className="hidden 2xl:block"><div className="sticky top-6 max-w-[260px] space-y-8">{left}</div></aside><div className="min-w-0"><div className="mx-auto max-w-[760px]">{children}</div></div><aside className="hidden lg:block"><div className="sticky top-6 ml-auto max-w-[260px] space-y-8">{right}</div></aside></div>;
}

export function RailSection({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return <section className="border-t border-line pt-3.5">{title && <h2 className="text-[12px] font-semibold text-ink-3">{title}</h2>}<div className={title ? "mt-2.5" : undefined}>{children}</div></section>;
}

export function AsideCard({ title, children, className = "" }: { title: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card p-5 ${className}`}><h2 className="text-[13px] font-semibold text-ink">{title}</h2><div className="mt-3">{children}</div></section>;
}

export function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link viewTransition to={to} className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12px] font-semibold text-accent hover:text-accent-ink">{children}<IconChevronRight size={13} /></Link>;
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-center px-6 py-14 text-center"><div className="text-[15px] font-semibold text-ink-2">{title}</div>{children && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-ink-4">{children}</p>}{action && <div className="mt-4">{action}</div>}</div>;
}

export function IntentLink({ onFocus, onBlur, onMouseEnter, onMouseLeave, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, ...props }: Omit<LinkProps, "prefetch">) {
  const [ready, setReady] = useState(false);
  const href = useHref(props.to);
  const location = useLocation();
  const context = useContext(UNSAFE_DataRouterContext);
  const framework = useContext(UNSAFE_FrameworkContext);
  const target = new URL(href, 'http://page.local');
  const differentPage = target.pathname + target.search !== location.pathname + location.search;
  const shouldPrefetch = ready && differentPage && !hasFreshPage(target);
  const clients = shouldPrefetch && href.startsWith('/') && !href.startsWith('//')
    ? context?.router.match(href)?.filter(m => framework?.manifest.routes[m.route.id]?.hasLoader && framework.manifest.routes[m.route.id]?.hasClientLoader).map(m => m.route.id) ?? []
    : [];
  target.hash = '';
  target.pathname += target.pathname.endsWith('/') ? '_.data' : '.data';
  target.searchParams.set('_routes', clients.join(','));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const start = () => {
    clear();
    timer.current = setTimeout(() => { timer.current = null; setReady(true); }, 100);
  };
  const cancel = () => { clear(); setReady(false); };
  useEffect(() => { cancel(); return clear; }, [props.to]);
  return <><Link {...props} prefetch={shouldPrefetch ? "render" : "none"} onFocus={(e) => { onFocus?.(e); if (!e.defaultPrevented) start(); }} onBlur={(e) => { onBlur?.(e); cancel(); }} onMouseEnter={(e) => { onMouseEnter?.(e); if (!e.defaultPrevented) start(); }} onMouseLeave={(e) => { onMouseLeave?.(e); cancel(); }} onTouchStart={(e) => { onTouchStart?.(e); if (!e.defaultPrevented) start(); }} onTouchMove={(e) => { onTouchMove?.(e); cancel(); }} onTouchEnd={(e) => { onTouchEnd?.(e); cancel(); }} onTouchCancel={(e) => { onTouchCancel?.(e); cancel(); }} />{clients.length > 0 && <link rel="prefetch" as="fetch" href={target.pathname + target.search} />}</>;
}
