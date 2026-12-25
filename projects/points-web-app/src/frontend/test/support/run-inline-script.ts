/**
 * 描画前に`<html>`へ反映するインラインスクリプトを、テストの文書の上で実行する。
 * happy-domは標準で文書内のスクリプトを実行しないため、スクリプトの文字列を関数として実行する。
 */
export function runInlineScript(script: string): void {
  // テストで、HTMLへ出力するのと同じ文字列のスクリプトを実行するため。
  // oxlint-disable-next-line typescript/no-implied-eval
  new Function(script)();
}
