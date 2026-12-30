/** Supabase 單次最多回 1000 筆，超過的部分會直接不見、不會報錯 */
const PAGE = 1000
/** 每輪同時抓幾頁：接近上限時不用多等一輪 */
const PARALLEL = 2

interface PageResult<T> { data: T[] | null; error: unknown }

/**
 * 分批讀完整張表。呼叫端的查詢必須有唯一欄位的排序（例如 .order('equipment_id')），
 * 否則頁與頁之間可能重複或漏列。任何一頁失敗就丟出錯誤，不回傳不完整的資料。
 */
export async function readAllRows<T>(fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>): Promise<T[]> {
  const rows: T[] = []
  for (let start = 0; ; start += PAGE * PARALLEL) {
    const pages = await Promise.all(Array.from({ length: PARALLEL }, (_, i) =>
      fetchPage(start + i * PAGE, start + (i + 1) * PAGE - 1)))
    for (const { data, error } of pages) {
      if (error) throw error
      rows.push(...(data ?? []))
    }
    if ((pages[PARALLEL - 1].data ?? []).length < PAGE) return rows
  }
}
