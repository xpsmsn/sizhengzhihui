// AI生成
// What a module (modules/<name>/module.ts) says about its addresses: its pages, its redirects and the
// paths the api process answers. Plain data, read by every process and by the web build; the site
// lists the modules it runs (site/modules/index.ts). The module's code plugs in through its own
// server.ts (backend/modules.ts) and web.tsx (apps/web/app/modules.ts).
import type { RedirectRule } from "./http-policy.ts";
export interface ModulePage {
  path: string;
  file: string;
  id?: string;
}
export interface ModuleLayout {
  layout: string;
  id?: string;
  pages: ModulePage[];
}
export interface ModuleDeclaration {
  name: string;
  pages?: Array<ModulePage | ModuleLayout>;
  adminPages?: ModulePage[];
  redirects?: RedirectRule[];
  apiPaths?: RegExp[];
}
export function defineModule(module: ModuleDeclaration): ModuleDeclaration {
  return module;
}
