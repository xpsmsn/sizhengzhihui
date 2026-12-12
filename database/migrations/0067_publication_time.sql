-- 发布方给的原始时间精度：日历日（YYYY-MM-DD）或确切时刻（ISO）。
-- 只有日期的信源此前被写成当天零点，站内渲染成假的 00:00；存下精度才能区分
-- “原文只有日期”与“恰好在零点发布”。旧行不回填：午夜时间戳无法还原原始精度。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS publication_time text;
