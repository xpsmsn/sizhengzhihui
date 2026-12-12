// AI生成
// Outbound HTTP for collectors, the image proxy and the paid APIs: SSRF guard, routing, limits.
import net from "node:net";
import { addAbortListener } from "node:events";
import { Agent, Client, ProxyAgent, fetch as undiciFetch, request, type Dispatcher } from "undici";
import { config } from "../config.ts";
import { assertPublicUrl, guardedLookup } from "./url.ts";
import { DEPLOYMENT, SITE } from "@aihot/site";
import { isBlockedAddress } from "./url.ts";
export type EgressRoute = "egress" | "direct";
let proxyAgent: ProxyAgent | null = null;
let directAgent: Agent | null = null;
let pinnedCurve: Agent | null = null;
let resolveEgress: ReturnType<typeof createEgressResolver> | null = null;
function egressResolver() {
  return resolveEgress ??= createEgressResolver(config.egressProxyUrl!);
}
function proxied(url: URL, route: EgressRoute): boolean {
  if (route !== "egress" || !config.egressProxyUrl) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return net.isIP(host) === 0 && !host.endsWith(".cn") && !host.endsWith(".local") && !DEPLOYMENT.directFetchHosts.includes(host);
}
function dispatcherFor(viaProxy: boolean): Dispatcher | undefined {
  if (viaProxy) {
    proxyAgent ??= createEgressProxy(config.egressProxyUrl!, egressResolver());
    return proxyAgent;
  }
  if (config.allowPrivateNetworkFetch) return undefined;
  directAgent ??= new Agent({ ...OUTBOUND_HTTP_OPTIONS, connect: { lookup: guardedLookup as never } });
  return directAgent;
}
function pinnedCurveAgent(): Agent | undefined {
  if (config.allowPrivateNetworkFetch) return undefined;
  pinnedCurve ??= new Agent({ ...OUTBOUND_HTTP_OPTIONS, connect: { lookup: guardedLookup as never, ecdhCurve: "prime256v1" } });
  return pinnedCurve;
}
function brokenHandshake(error: unknown): boolean {
  let cause: unknown = error;
  for (let depth = 0; depth < 4 && cause; depth++) {
    const code = (cause as { code?: string }).code;
    if (code === "ERR_SSL_BAD_ECPOINT") return true;
    cause = (cause as { cause?: unknown }).cause;
  }
  return false;
}
export interface GuardedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  redirectPolicy?: "same-origin";
  route?: EgressRoute;
}
export interface GuardedResponse {
  status: number;
  url: string;
  headers: Headers;
  body: Buffer;
  text(): string;
}
export const DEFAULT_UA = `Mozilla/5.0 (compatible; ${SITE.crawlerName}; +${config.siteUrl}/about)`;
export async function guardedFetch(input: string, opts: GuardedFetchOptions = {}): Promise<GuardedResponse> {
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
  const route = opts.route ?? "egress";
  const check = (target: string) => withinDeadline(assertPublicUrl(target, config.allowPrivateNetworkFetch,
    proxied(new URL(target), route) ? egressResolver() : undefined), signal);
  let url = await check(input);
  const maxRedirects = opts.maxRedirects ?? 5;
  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
  const headers = new Headers({ "user-agent": DEFAULT_UA, "accept-language": "zh-CN,zh;q=0.9,en;q=0.8", ...(opts.headers ?? {}) });
  const publicHeaders = new Set(["accept", "accept-language", "accept-encoding", "user-agent", "cache-control", "if-modified-since", "if-none-match", "range", "if-range"]);
  const originBound = opts.redirectPolicy === "same-origin" || opts.body !== undefined || Object.keys(opts.headers ?? {}).some((name) => !publicHeaders.has(name.toLowerCase()));
  const initialOrigin = url.origin;
  let method = (opts.method ?? "GET").toUpperCase();
  let requestBody = opts.body;
  for (let hop = 0; ; hop++) {
    const viaProxy = proxied(url, route);
    let res: Awaited<ReturnType<typeof undiciFetch>>;
    try {
      res = await undiciFetch(url, { method, headers: Object.fromEntries(headers), body: requestBody, redirect: "manual", dispatcher: dispatcherFor(viaProxy), signal, });
    } catch (error) {
      const pinned = !viaProxy && brokenHandshake(error) ? pinnedCurveAgent() : undefined;
      if (!pinned || signal.aborted) throw error;
      res = await undiciFetch(url, { method, headers: Object.fromEntries(headers), body: requestBody, redirect: "manual", dispatcher: pinned, signal, });
    }
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get("location")) {
      await res.body?.cancel();
      if (hop >= maxRedirects) throw new Error("Too many redirects");
      const next = new URL(res.headers.get("location")!, url);
      if (originBound && next.origin !== initialOrigin) throw new Error("Blocked cross-origin redirect for a protected request");
      url = await check(next.toString());
      if (((res.status === 301 || res.status === 302) && method === "POST") || (res.status === 303 && method !== "GET" && method !== "HEAD")) {
        method = "GET";
        requestBody = undefined;
        for (const name of ["content-encoding", "content-language", "content-location", "content-type", "content-length"]) headers.delete(name);
      }
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new Error(`Response too large from ${url.hostname}`);
        chunks.push(Buffer.from(chunk));
      }
    }
    const body = Buffer.concat(chunks);
    return { status: res.status, url: url.toString(), headers: res.headers as unknown as Headers, body, text: () => decodeBody(body, res.headers.get("content-type")), };
  }
}
async function withinDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let subscription: ReturnType<typeof addAbortListener> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => { subscription = addAbortListener(signal, () => reject(signal.reason)); })]);
  } finally {
    subscription?.[Symbol.dispose]();
  }
}
function decodeBody(body: Buffer, contentType: string | null): string {
  const m = /charset=([\w-]+)/i.exec(contentType ?? "");
  let charset = m?.[1]?.toLowerCase() ?? "utf-8";
  if (!m) {
    const head = body.subarray(0, 2048).toString("latin1");
    const meta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head) ?? /encoding=["']([\w-]+)["']/i.exec(head);
    if (meta) charset = meta[1]!.toLowerCase();
  }
  let text: string;
  try {
    text = new TextDecoder(charset === "gb2312" ? "gbk" : charset).decode(body);
  } catch {
    text = body.toString("utf8");
  }
  return text.replace(/\uFFFD+/g, "\uFFFD");
}
// AI生成
// Resolve abroad for outbound proxy traffic, then CONNECT to the checked address. Local getaddrinfo
// can spend 20 s on a blocked name and occupy the lookup pool for unrelated images. Letting the proxy
// resolve an unchecked name instead would allow DNS rebinding into this host or its private network.
export const OUTBOUND_HTTP_OPTIONS = { allowH2: false } as const;
type Resolve = (hostname: string) => Promise<string[]>;
type ConnectOptions<T> = Omit<Dispatcher.ConnectOptions<T>, "origin">;
type ConnectCallback<T> = (error: Error | null, data: Dispatcher.ConnectData<T>) => void;
class PinnedProxyClient extends Client {
  private readonly resolve: Resolve;
  constructor(origin: URL, options: object, resolve: Resolve) {
    super(origin, options);
    this.resolve = resolve;
  }
  override connect<T = null>(options: ConnectOptions<T>): Promise<Dispatcher.ConnectData<T>>;
  override connect<T = null>(options: ConnectOptions<T>, callback: ConnectCallback<T>): void;
  override connect<T = null>(options: ConnectOptions<T>, callback?: ConnectCallback<T>): Promise<Dispatcher.ConnectData<T>> | void {
    const work = this.connectPublic(options);
    if (!callback) return work;
    void work.then((data) => callback(null, data), (error: Error) => callback(error, undefined as never));
  }
  private async connectPublic<T>(options: ConnectOptions<T>): Promise<Dispatcher.ConnectData<T>> {
    const target = new URL(`http://${options.path}`);
    const host = target.hostname.replace(/^\[|\]$/g, "");
    const addresses = net.isIP(host) ? [host] : await this.resolve(host);
    if (!addresses.length || addresses.some(isBlockedAddress)) throw new Error(`Blocked proxy address for ${host}`);
    const address = addresses.find((a) => net.isIP(a) === 4) ?? addresses[0]!;
    const authority = `${net.isIP(address) === 6 ? `[${address}]` : address}:${target.port || 80}`;
    return super.connect({ ...options, path: authority, headers: { ...options.headers, host: authority } });
  }
}
export function createEgressProxy(proxyUrl: string, resolve: Resolve): ProxyAgent {
  return new ProxyAgent({ uri: proxyUrl, ...OUTBOUND_HTTP_OPTIONS, proxyTls: OUTBOUND_HTTP_OPTIONS,
    proxyTunnel: true, clientFactory: (origin, options) => new PinnedProxyClient(origin, options, resolve) });
}
export function createEgressResolver(proxyUrl: string): Resolve {
  const dns = new ProxyAgent({ uri: proxyUrl, ...OUTBOUND_HTTP_OPTIONS, proxyTls: OUTBOUND_HTTP_OPTIONS, maxResponseSize: 64 * 1024 });
  const cache = new Map<string, { addresses: string[]; until: number }>();
  const pending = new Map<string, Promise<string[]>>();
  return (host) => {
    const cached = cache.get(host);
    if (cached && cached.until > Date.now()) return Promise.resolve(cached.addresses);
    let work = pending.get(host);
    if (!work) {
      work = (async () => {
        const signal = AbortSignal.timeout(5_000);
        const records = (await Promise.all(["A", "AAAA"].map(async (type) => {
          const url = new URL("https://cloudflare-dns.com/dns-query");
          url.search = new URLSearchParams({ name: host, type }).toString();
          const res = await request(url, { dispatcher: dns, signal, headers: { accept: "application/dns-json" } });
          if (res.statusCode !== 200) { await res.body.dump(); throw new Error(`DNS upstream ${res.statusCode}`); }
          const data = await res.body.json() as { Status?: number; Answer?: Array<{ type: number; data: string; TTL: number }> };
          if (data.Status !== 0) throw new Error(`DNS lookup failed for ${host}`);
          return (data.Answer ?? []).filter((a) => a.type === 1 || a.type === 28);
        }))).flat();
        const addresses = records.map((r) => r.data);
        if (!addresses.length || addresses.some(isBlockedAddress)) throw new Error(`Blocked proxy address for ${host}`);
        cache.delete(host);
        if (cache.size >= 256) cache.delete(cache.keys().next().value!);
        cache.set(host, { addresses, until: Date.now() + Math.max(0, Math.min(60, ...records.map((r) => r.TTL || 0))) * 1000 });
        return addresses;
      })().finally(() => pending.delete(host));
      pending.set(host, work);
    }
    return work;
  };
}
