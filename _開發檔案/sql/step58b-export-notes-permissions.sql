-- Step 58：料卡出口須知（2/2 授權）⚠️ 程式部署完成後才執行
-- 太早執行的話，舊版程式不認得這兩個權限，管理員角色會無法儲存權限設定。
-- 只授予「管理員」；其他角色由管理員在「系統管理 → 角色管理 → 料卡細節」勾選。
INSERT INTO role_permissions (role_id, permission_key)
SELECT id, 'view_export_notes' FROM roles WHERE name = '管理員'
UNION ALL SELECT id, 'edit_export_notes' FROM roles WHERE name = '管理員'
ON CONFLICT DO NOTHING;
