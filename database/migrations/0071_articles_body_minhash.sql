-- 正文 MinHash 签名（128 个有符号 int32）：基于正文 5-gram，估算 Jaccard 相似度，
-- 抗局部增删与网站模板差异。只加可空列；历史数据由一次性脚本回填。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS body_minhash integer[];
