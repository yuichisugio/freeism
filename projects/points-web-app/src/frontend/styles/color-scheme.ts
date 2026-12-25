/**
 * 描画前にOSの配色の設定を`<html>`へ反映し、設定の変更にも追従するスクリプト。
 * HeroUIのダークの変数は`.dark`と`[data-theme="dark"]`で当たるため、両方を付け替える。
 * 画面の読み込み中も描画後も、ページを開いている間は変更を待ち受ける。
 * @see ../routes/__root.tsx
 * @see ./color-scheme.test.ts
 */
export const colorSchemeInitScript = `(() => {
  const darkQuery = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const root = document.documentElement;
    root.classList.toggle("dark", darkQuery.matches);
    root.dataset.theme = darkQuery.matches ? "dark" : "light";
  };
  apply();
  darkQuery.addEventListener("change", apply);
})()`;
