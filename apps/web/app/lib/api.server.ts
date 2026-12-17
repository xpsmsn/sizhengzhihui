import { data, isRouteErrorResponse, redirect, type HeadersArgs } from "react-router";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from "node:http";

// Server-side HTTP client for route loaders, and the cache lifetimes routes give their pages. The web
// process never touches the database; SSR reads the api over loopback with keep-alive, one or two
// requests per page.

export const API_BASE_URL = process.env.API_BASE_URL || "http://127.0.0.1:3001";

class ApiError extends Error {
  readonly status: number;
  readonly mergedInto: string | null;
  readonly requestId: string | null;
  constructor(status: number, mergedInto: string | null, requestId: string | null) {
    super(`api ${status}`);
    this.status = status;
    this.mergedInto = mergedInto;
    this.requestId = requestId;
  }
}

export async function apiGet<T>(path: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; responseHeaders?: Headers }): Promise<T> {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      headers: { accept: "application/json", "x-aihot-ssr": "1", ...init?.headers },
      redirect: "manual",
      signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { mergedInto?: string } | null;
      throw new ApiError(res.status, res.status === 308 ? (body?.mergedInto ?? null) : null, res.headers.get("X-Request-Id"));
    }
    res.headers.forEach((value, name) => init?.responseHeaders?.set(name, value));
    return (await res.json()) as T;
  } catch (error) {
    if (!init?.signal?.aborted && (!(error instanceof ApiError) || error.status >= 500)) {
      logError(error, { msg: "ssr api request failed", method: "GET", path,
        ...(error instanceof ApiError ? { status: error.status, upstreamRequestId: error.requestId } : {}),
      });
    }
    throw error;
  }
}

/**
 * Maps API failures to route responses: real 404s, the permanent redirect of a merged page (`merged`
 * gives the page of the id it was merged into), the search-busy page, otherwise 503.
 */
export async function loadOr404<T>(path: string, opts: { busyRedirect?: string; merged?: (id: string) => string; responseHeaders?: Headers; signal?: AbortSignal } = {}): Promise<T> {
  try {
    return await apiGet<T>(path, { responseHeaders: opts.responseHeaders, signal: opts.signal });
  } catch (error) {
    if (opts.signal?.aborted) throw error;
    if (error instanceof ApiError) {
      if (error.status === 404) throw data({ message: "not_found" }, { status: 404 });
      if (error.mergedInto && opts.merged) throw redirect(opts.merged(error.mergedInto), 308);
      if (error.status === 503 && opts.busyRedirect) throw redirect(opts.busyRedirect);
      if (error.status === 400) throw data({ message: "bad_request" }, { status: 400 });
    }
    throw data({ message: "unavailable" }, { status: 503 });
  }
}

export const BROWSER_MAX_SECONDS = 300;

export function edgeTtl(seconds: number): Record<string, string> {
  return { "Cache-Control": `public, s-maxage=${seconds}` };
}

/**
 * A page's data with the one lifetime it is cached for: shared caches keep it `seconds`, never past the
 * absolute deadline the api gave a proxy or CDN in front for its own data (`upstream`). The browser
 * reuses the result until `expiresAt`, that same deadline but at most BROWSER_MAX_SECONDS from now.
 * Time the page already spent in a cache is used up, and a revisit never renews it. Pair it with `pageHeaders`.
 */
export function cachedPage<T extends object>(seconds: number, value: T, upstream?: Headers) {
  const now = Date.now();
  const second = Math.floor(now / 1000);
  let deadline = second + seconds;
  const sourceDeadline = upstream?.get("X-Accel-Expires");
  if (sourceDeadline?.startsWith("@")) deadline = Math.min(deadline, Number(sourceDeadline.slice(1)));
  if (sourceDeadline === "0" || /(?:no-cache|no-store)/i.test(upstream?.get("Cache-Control") ?? "")) deadline = second;
  const left = (until: number) => Math.floor(until - now / 1000);
  const browserDeadline = Math.min(deadline, second + BROWSER_MAX_SECONDS);
  return data(
    { ...value, expiresAt: left(browserDeadline) > 0 ? browserDeadline * 1000 : 0 },
    { headers: left(deadline) > 0 ? { ...edgeTtl(left(deadline)), "X-Accel-Expires": `@${deadline}` } : { "Cache-Control": "no-cache", "X-Accel-Expires": "0" } },
  );
}

export function pageHeaders({ loaderHeaders }: HeadersArgs) {
  return loaderHeaders;
}

export async function adminGet<T>(request: Request, path: string): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: { accept: "application/json", cookie: request.headers.get("cookie") ?? "", "user-agent": request.headers.get("user-agent") ?? "" },
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
  });
  if (res.status === 401) {
    const url = new URL(request.url);
    throw redirect(`/api/auth/login?${new URLSearchParams({ return: url.pathname + url.search })}`);
  }
  if (res.status === 404) throw data({ message: "not_found" }, { status: 404 });
  if (!res.ok) {
    let detail = `api ${res.status}`;
    try {
      detail = ((await res.json()) as { detail?: string }).detail ?? detail;
    } catch {
    }
    throw data({ message: detail }, { status: res.status >= 500 ? 503 : res.status });
  }
  return (await res.json()) as T;
}


export function logError(error: unknown, context: { msg: string; method?: string; path?: string; status?: number; upstreamRequestId?: string | null }) {
  const details = (value: unknown) => value instanceof Error
    ? { name: value.name, message: value.message, stack: value.stack }
    : { message: String(value) };
  console.error(JSON.stringify({ level: "error", ...context, path: context.path?.split("?")[0], err: {
    ...details(error), ...(error instanceof Error && error.cause !== undefined ? { cause: details(error.cause) } : {}),
  } }));
}

export function handleError(error: unknown, { request }: { request: Request }) {
  if (request.signal.aborted) return;
  const routeError = isRouteErrorResponse(error) ? error : null;
  if (routeError && routeError.status < 500) return;
  const cause = routeError && "error" in routeError ? routeError.error : error;
  logError(cause, { msg: "web render failed", method: request.method, path: new URL(request.url).pathname, status: routeError?.status });
}

// Passes an api-owned request to the api process and streams the answer back; the web server and the
// development server both use it. Only end-to-end headers cross: the hop-by-hop ones (RFC 9110 §7.6.1)
// describe one connection, and the hop to the api is a different, pooled one.

const API = new URL(API_BASE_URL);
const HOP_BY_HOP = ["connection", "keep-alive", "proxy-connection", "te", "transfer-encoding", "upgrade"];

function endToEnd(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const drop = new Set([...HOP_BY_HOP, ...String(headers.connection ?? "").toLowerCase().split(",").map((name) => name.trim())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !drop.has(name)));
}

export function proxyToApi(req: IncomingMessage, res: ServerResponse, set: OutgoingHttpHeaders = {}): void {
  const headers: OutgoingHttpHeaders = { ...endToEnd(req.headers), ...set };
  if (req.headers["transfer-encoding"] && req.headers["content-length"] === undefined) headers["transfer-encoding"] = "chunked";
  const upstream = httpRequest({ hostname: API.hostname, port: API.port, path: req.url, method: req.method, headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, endToEnd(up.headers));
    up.pipe(res);
  });
  upstream.on("error", (error) => {
    logError(error, { msg: "api proxy request failed", method: req.method, path: req.url });
    res.statusCode = 502;
    res.end("api unavailable");
  });
  req.pipe(upstream);
}

