-- 正文指纹：归一化（去标点空白、大小写归一）正文的 SHA256，用于识别标题不同但正文相同的转载。
-- 只加可空列；历史数据由一次性脚本回填，不随迁移做重活。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS body_fingerprint text;
