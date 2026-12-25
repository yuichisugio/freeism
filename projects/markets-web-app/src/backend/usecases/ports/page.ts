/** ページに分けた一覧の1ページ分。 */
export interface Page<Item> {
  items: Item[];
  /** 1から始まるページ番号。 */
  page: number;
  /** 1ページの表示件数。 */
  pageSize: number;
  hasNext: boolean;
}
