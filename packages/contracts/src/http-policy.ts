// AI生成
// Outward HTTP behaviour, defined once: CORS, the public interface version, redirects and which process
// owns a path, the engine's and then those of the site's modules. The API server and the web server both
// read this module.
import { ABOUT, POLICY, SITE } from "@aihot/site";
import { MODULES } from "@aihot/site/modules";
export const PUBLIC_API_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Accept, If-None-Match, If-Modified-Since",
  "Access-Control-Expose-Headers": [
    "ETag",
    "Last-Modified",
    "Retry-After",
    "X-Request-Id",
    "Deprecation",
    "Sunset",
    "Link",
    ...Object.keys(POLICY.terms.headers ?? {}),
  ].join(", "),
  "Access-Control-Max-Age": "86400",
};
export const PUBLIC_INTERFACE_VERSION = SITE.interfaceVersion;
export const NO_STORE = "no-store";
export interface RedirectRule {
  match: "exact" | "regex" | "prefix";
  path: string;
  status: 301 | 302 | 307 | 308 | 404 | 410;
  location?: string;
  keepQuery?: boolean;
  fragment?: string;
  headers?: Record<string, string>;
  why?: string;
}
const ENGINE_REDIRECTS: RedirectRule[] = [
  { match: "regex", path: "^/(all|about|agent|changelog|feedback|starred|more|privacy|terms)/+$", status: 301, location: "/$1", keepQuery: true, },
  { match: "regex", path: "^/(feed|rss|rss\\.xml|atom\\.xml)$", status: 301, location: "/feed.xml", keepQuery: true, why: "RSS reader aliases", headers: { "Cache-Control": "private, no-store" }, },
  { match: "prefix", path: "/sources", status: 302, location: "/admin/sources*", why: "admin bookmarks" },
  { match: "exact", path: "/daily/archive", status: 301, location: "/insights", why: "日报合订本已下线" },
  { match: "prefix", path: "/daily", status: 301, location: "/insights*", keepQuery: true, why: "政策解读换了地址" },
];
export interface RedirectDecision {
  status: number;
  location: string | null;
  headers: Record<string, string>;
}
export function resolveRedirect(pathname: string, search: string): RedirectDecision | null {
  for (const rule of tables().redirects) {
    let location: string | null = null;
    if (rule.match === "exact") {
      if (pathname !== rule.path) continue;
      location = rule.location ?? null;
    } else if (rule.match === "prefix") {
      const inTree = rule.path.endsWith("/")
        ? pathname.startsWith(rule.path)
        : pathname === rule.path || pathname.startsWith(`${rule.path}/`);
      if (!inTree) continue;
      location = rule.location ? rule.location.replace("*", pathname.slice(rule.path.length)) : null;
    } else {
      const m = new RegExp(rule.path).exec(pathname);
      if (!m) continue;
      location = rule.location ? rule.location.replace(/\$(\d)/g, (_s, i: string) => m[Number(i)] ?? "") : null;
    }
    if (location && rule.keepQuery && search) location += search;
    if (location && rule.fragment) location += `#${rule.fragment}`;
    return { status: rule.status, location, headers: rule.headers ?? {} };
  }
  return null;
}
export const OAUTH_PROBE_PATHS = [
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-authorization-server/api/mcp",
  "/.well-known/openid-configuration",
  "/.well-known/openid-configuration/api/mcp",
  "/api/mcp/.well-known/oauth-protected-resource",
  "/api/mcp/.well-known/oauth-authorization-server",
  "/api/mcp/.well-known/openid-configuration",
];
export const CONTACT_ALIASES = (["wechat", "feishu"] as const).flatMap((slot) => { const file = ABOUT.maker?.[slot]?.alias; return file ? [{ slot, file }] : []; });
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ENGINE_API_PATHS: RegExp[] = [
  /^\/api\//,
  /^\/feed(\.xml|\/.*)?$/,
  /^\/(rss|rss\.xml|atom\.xml)$/,
  /^\/openapi-v1\.json$/,
  /^\/(llms\.txt|robots\.txt|sitemap\.xml|manifest\.webmanifest)$/,
  /^\/sitemaps\//,
  /^\/\.well-known\//,
  /^\/(favicon\.ico|icon\.png|icon-192\.png|apple-icon\.png|logo\.svg)$/,
  ...(SITE.rootIcons.length ? [new RegExp(`^\\/(${SITE.rootIcons.map(literal).join("|")})$`)] : []),
  /^\/(og|contact)\//,
  ...(CONTACT_ALIASES.length ? [new RegExp(`^\\/(${CONTACT_ALIASES.map((a) => literal(a.file)).join("|")})$`)] : []),
  /^\/[0-9a-f]{32}\.txt$/,
  /^\/items\/[^/]+\/markdown$/,
];
let built: { redirects: RedirectRule[]; apiPaths: RegExp[] } | null = null;
function tables() {
  built ??= { redirects: [...ENGINE_REDIRECTS, ...MODULES.flatMap((m) => m.redirects ?? [])], apiPaths: [...ENGINE_API_PATHS, ...MODULES.flatMap((m) => m.apiPaths ?? [])], };
  return built;
}
export function apiOwnedPatterns(): readonly RegExp[] {
  return tables().apiPaths;
}
export function isApiOwned(pathname: string): boolean {
  return tables().apiPaths.some((re) => re.test(pathname));
}
