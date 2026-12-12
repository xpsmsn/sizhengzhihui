-- 指纹来源：'body'（基于足够长的正文）或 'title-summary'（正文缺失，用标题加摘要，弱证据）。
-- 弱证据不参与自动合并，只走文件键或模型复核。只加可空列；历史数据由一次性脚本回填。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS fingerprint_kind text;
