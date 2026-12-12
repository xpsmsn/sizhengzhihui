-- 人工覆盖条目级正文授权：'official-document'（可全文展示）、'quote-only'（只做引用）、
-- 'none'（交回信源开关）。留空表示沿用 articles.body_licence。只加可空列。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS body_licence_override text;
