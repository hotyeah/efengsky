-- 自动备份数据指纹：定时备份先比对指纹，数据与最近一份备份一致时跳过写入，节省空间
ALTER TABLE auto_backups ADD COLUMN data_hash TEXT;