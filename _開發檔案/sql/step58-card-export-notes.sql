-- Step 58：料卡出口須知（1/2 建表）
-- 執行順序：① 本檔 → ② 部署程式 → ③ step58b-export-notes-permissions.sql
-- 只新增一張表，不動既有資料；可安全重複執行。
--
-- 為什麼不加在 equipment_cards：整列料卡會送到每個登入者的瀏覽器，畫面隱藏不等於拿不到。
CREATE TABLE IF NOT EXISTS card_export_notes (
  equipment_id TEXT NOT NULL REFERENCES equipment_cards(equipment_id) ON UPDATE CASCADE ON DELETE CASCADE,
  country TEXT NOT NULL CHECK (country = btrim(country) AND char_length(country) BETWEEN 1 AND 30),
  content TEXT,
  content_image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  content_table_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT,
  PRIMARY KEY (equipment_id, country)
);

-- 全鎖：不建任何 policy、收回直連權限，只有伺服器端（service_role）能讀寫
ALTER TABLE card_export_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE card_export_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE card_export_notes TO service_role;

NOTIFY pgrst, 'reload schema';
