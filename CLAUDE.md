# 設備料卡管理系統

本專案的共用規則由 ai-os 外掛在開對話時載入（只支援 Windows）。這個對話沒有收到「AI OS 共用規則」時，先提醒使用者安裝或啟用 ai-os 外掛。

## 回答偏好

- 簡潔、無開場白；不確定就直說。
- 指令可加 `rtk` 前綴節省用量（見使用者層 RTK.md）。

## CodeGraph 工作規範（強制）

本專案已安裝 **CodeGraph**（npm 套件 `@colbymchenry/codegraph`），並設定為 Claude Code MCP server。

**換機器時的初始化步驟**（在 Git Bash 執行）：
```bash
npm install -g @colbymchenry/codegraph
cd 設備料卡
codegraph init        # 建立索引（約 2–3 秒）；舊版索引可用 codegraph index . 整個重建
# ⚠️ 用 CCD（Claude Desktop App）時必須用 claude mcp add，不能用 codegraph install
# ⚠️ Windows 要包 cmd /c；Git Bash 要加 MSYS_NO_PATHCONV=1，否則 /c 會被轉成 C:/
MSYS_NO_PATHCONV=1 claude mcp add --scope user codegraph -- cmd /c codegraph serve --mcp
claude mcp list       # 確認 codegraph 顯示 ✔ Connected
# 重新開啟 session 讓 MCP tools 生效
```

> **背景**：`codegraph install` 把設定寫入 `~/.claude/settings.json`（舊格式），但 CCD 只讀 `~/.claude.json`（新格式）。`claude mcp add --scope user` 才是正確路徑。
>
> ⚠️ **不要裝 npm 上的 `codegraph`**（無 scope）：那是只有 `package.json` 的空殼套件，裝了也沒有 `codegraph` 指令。在 PowerShell 執行 `claude mcp add ... -- ...` 也會因為 `--` 被吃掉而報錯 `unknown option '--mcp'`，請改用 Git Bash。

**這是預設行為，不需要使用者每次提醒才執行。** 每次要修改程式碼前，主 session 要主動照下面流程走，不要等使用者說「記得用 CodeGraph」才做。

⚠️ **worktree 注意事項**：每個 git worktree 是獨立目錄，`.codegraph/` 索引不會跨 worktree 共用。換一個新 worktree 第一次用 CodeGraph 前，先確認 `.codegraph/` 是否存在；不存在的話要先 `codegraph init` 建索引，否則 `codegraph_explore`/`codegraph_search` 會查不到東西、或回傳其他目錄的舊內容而不自知。若查詢結果跟實際檔案內容對不上（例如 Read 出來的內容跟 codegraph_explore 顯示的不同），視為索引失準，直接改用 Grep 驗證，不要採信 codegraph 的結果。

**每次修改 code 前的強制流程**：
1. 用「功能描述」呼叫 `codegraph_explore` → 找出要改的 symbol 名稱
2. **確定 symbol 後，再用 symbol 名稱呼叫 `codegraph_explore`** → 取得 caller 清單（blast radius）
   - ⚠️ 步驟 1 是「探索理解」，步驟 2 才是「blast radius check」，兩者目的不同，不可合併
   - ⚠️ 用功能描述查詢不等於 blast radius check，即使結果看起來已經夠用
3. **用 `Grep` 交叉驗證**：搜尋 symbol 名稱確認實際使用點，與 codegraph 結果比對
   - 指令範例：`Grep: <ComponentName` 或 `Grep: import.*ComponentName`
   - ⚠️ codegraph 對 JSX `<Component>` 呼叫的追蹤有盲點，Grep 是必要的安全網
   - 若兩者有落差，以 Grep 結果為準，補查遺漏的檔案
4. 逐一確認每個 caller 是否需要同步修改，**明確列出「需改 / 不需改」的理由**
5. 將所有受影響的地方一起改完
6. `npm run build` 驗證
7. 若有新增/刪除檔案，執行 `codegraph sync` 更新索引

**原因**：多次出現「改A壞B」前例（如新增 permission key 只改 UI、未同步更新 API 白名單）。CodeGraph 有時漏報 JSX component caller（已驗證），Grep 作為補充確保不遺漏。「用功能描述探索」與「用 symbol 名稱查 caller」是兩個不同步驟，前者不能取代後者。

## 核心既有元件保護原則（強制）

**這條規則是針對「新功能實作」的範圍限制，不是永久凍結。** 若有新需求或優化要調整現有元件，在該 Step 的規格中明確說明即可。

新功能實作時，**未在規格中明確列出的既有元件一律不得修改**：

| 元件 | 說明 |
|------|------|
| `src/components/PhotoWall.tsx` | 主頁照片牆 |
| `src/components/EquipmentCardItem.tsx` | 卡片縮圖 |
| `src/components/CardDetailDialog.tsx` | Lightbox |
| `src/components/CardFormDialog.tsx` | 新增/編輯料卡 |
| `src/components/BatchImportDialog.tsx` | CSV 匯入 |
| `src/app/page.tsx` | 首頁入口 |

**允許的最小侵入**（需在規格中明確列出）：
- 加新 prop，且必須有預設值不破壞現有呼叫端
- 加一個入口連結或圖示，不改變版面結構

**未列在規格的既有元件，禁止**：
- 改 className / 樣式
- 改現有 handler 邏輯
- 改 layout 結構
- 新增影響既有功能的 state

**新功能優先走獨立路由**：新頁面開新路由（如 `/tracker`、`/groups`），現有頁面只加一個入口連結，不動內部邏輯。

## 完成標準（本專案追加）

- 每個功能完成後 `npm run build` 必須通過
- 不確定時先問，不要自行假設
- 照片操作採暫存機制（按儲存才呼叫 Cloudinary API）
- 破壞性操作必須使用 `ConfirmDialog`，不用原生 `confirm()`
- **PR 合併前**：主 Agent 必須列出所有**修改過的既有檔案**，每個改動說明理由；若有核心保護元件被改動，必須先取得使用者確認才能繼續

## 知識庫（資料夾存在才查／寫）

`CoreBrain`（原紀錄路徑 `C:\Users\jay10\.claude\CoreBrain\`）：開發前查 Bug 百科與設備料卡實體頁，完成後回寫。
