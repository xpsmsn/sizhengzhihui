-- 条目级正文授权：'official-document'（著作权法第五条不适用的国家机关文件，可全文展示）、
-- 'quote-only'（无论信源开关如何都只做引用）、NULL（沿用信源 site_fulltext）。
-- 只加可空列；历史数据不回填，由一次性脚本按信源与栏目规则标注后再重新发布。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS body_licence text;
