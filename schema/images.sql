-- 画像生成履歴・管理テーブル
CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT DEFAULT '', -- 画像タイトル（日本語20文字以内。空ならAI自動命名の対象）
    prompt TEXT NOT NULL,
    negative_prompt TEXT DEFAULT '',
    translated_prompt TEXT DEFAULT '',
    translated_negative_prompt TEXT DEFAULT '',
    width INTEGER DEFAULT 512,
    height INTEGER DEFAULT 512,
    steps INTEGER DEFAULT 20,
    cfg_scale REAL DEFAULT 7.0,
    seed INTEGER DEFAULT -1,
    sampler_name TEXT DEFAULT 'euler_a',
    image_path TEXT NOT NULL, -- 画像の保存先。空文字は「仮登録」（画像未生成。生成して保存すると同じレコードに画像が付く）
    parent_id INTEGER DEFAULT NULL,
    server_id TEXT DEFAULT '',
    server_name TEXT DEFAULT '',
    server_select_id TEXT DEFAULT '', -- 生成画面で選んだサーバー選択肢（単体 ID または group:xxx）。再編集時の復元用。空の場合は server_id を使う
    theme TEXT DEFAULT '',
    group_tag TEXT DEFAULT '',
    clean_output INTEGER DEFAULT 0, -- クリーン出力 (0:オフ / 1:オン マゼンタ単色背景・影や特殊効果なし)
    generation_time_ms INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_images_created_at ON images(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_parent_id ON images(parent_id);
CREATE INDEX IF NOT EXISTS idx_images_theme ON images(theme);
CREATE INDEX IF NOT EXISTS idx_images_group_tag ON images(group_tag);
