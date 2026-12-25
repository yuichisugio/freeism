/**
 * ブラウザの画面のURLを、指定したパスとクエリにする。
 * 画面のテストはメモリ上の履歴で経路を描くため、画面のURLを読む標準の処理（OAuthの署名付きのクエリを付ける`oauthProviderClient`）に合わせて使う。
 * 描画の前に呼ぶ。
 */
export function openBrowserLocation(path: string): void {
  window.history.replaceState(null, "", path);
}
