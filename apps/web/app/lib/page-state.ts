import type { ClientLoaderFunctionArgs, ShouldRevalidateFunction } from 'react-router';

const pages = new Map<string, unknown>();
const MAX_PAGES = 16;
const addressOf = (url: URL) => url.pathname + url.search;
const deadlineOf = (value: unknown) => (value as { expiresAt?: number } | null)?.expiresAt ?? 0;

export function hasFreshPage(url: URL): boolean {
  return deadlineOf(pages.get(addressOf(url))) > Date.now();
}

/**
 * A page's client loader and the router hook that goes with it, made together so they agree on `key`.
 * `key` names the result an address reads, as the address that holds it. Addresses with one key share
 * that result (the tabs of a page that reads the same data) and only the first read asks the server.
 * By default every address has its own.
 */
export function pageReuse<T>(key: (url: URL) => string = addressOf) {
  async function clientLoader({ request, serverLoader }: ClientLoaderFunctionArgs) {
    const held = key(new URL(request.url));
    const previous = pages.get(held);
    pages.delete(held);
    if (deadlineOf(previous) > Date.now()) {
      pages.set(held, previous);
      return previous as Awaited<ReturnType<typeof serverLoader<T>>>;
    }
    const result = await serverLoader<T>();
    if (!request.signal.aborted && deadlineOf(result) > Date.now()) {
      pages.set(held, result);
      if (pages.size > MAX_PAGES) pages.delete(pages.keys().next().value!);
    }
    return result;
  }
  clientLoader.hydrate = true as const;
  const shouldRevalidate: ShouldRevalidateFunction = ({ currentUrl, nextUrl, defaultShouldRevalidate }) => {
    if (defaultShouldRevalidate && addressOf(currentUrl) === addressOf(nextUrl)) pages.delete(key(nextUrl));
    return defaultShouldRevalidate || key(currentUrl) === key(nextUrl);
  };
  return { clientLoader, shouldRevalidate };
}

import { isRouteErrorResponse } from "react-router";
import type { HydrationOptions } from "react-dom/client";

const RECOVERY_RELEASE_KEY = "aihot-render-recovery-release";

export function createRenderErrorHandler(documentRelease: string | null) {
  let checking = false;
  return async (error: unknown, info: Parameters<NonNullable<HydrationOptions["onCaughtError"]>>[1]) => {
    console.error(error, info);
    const failedUrl = window.location.href;
    if (isRouteErrorResponse(error) || /^\/admin(?:\/|$)/.test(new URL(failedUrl).pathname)
      || !documentRelease || documentRelease === "dev" || checking) return;
    checking = true;
    try {
      const storage = window.sessionStorage;
      if (storage.getItem(RECOVERY_RELEASE_KEY) === documentRelease) return;
      const response = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (!response.ok) return;
      const health = await response.json() as { ok?: unknown; release?: unknown };
      if (health.ok !== true || typeof health.release !== "string" || !health.release
        || health.release === "dev" || health.release === documentRelease) return;
      if (window.location.href !== failedUrl) return;
      storage.setItem(RECOVERY_RELEASE_KEY, documentRelease);
      window.location.reload();
    } catch {
    } finally {
      checking = false;
    }
  };
}

