/**
 * 画面で作った内容を、ファイルとしてダウンロードさせる。
 * ブラウザ内の`Blob`とオブジェクトURLのダウンロードリンクを使い、保存名は`<a download>`で指定する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvファイル日時
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export function downloadFile(fileName: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
