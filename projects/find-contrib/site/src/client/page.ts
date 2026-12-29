/** どのページでも使う、メニューとコピーの操作。 */

// --------------------------------------------------
// 狭い画面のメニュー
// --------------------------------------------------

const menu = document.querySelector<HTMLButtonElement>(".more");
const setMenu = (open: boolean) => menu?.setAttribute("aria-expanded", String(open));

document.addEventListener("click", ({ target }) => {
  const pressed = menu?.contains(target as Node) ?? false;
  setMenu(pressed && menu!.getAttribute("aria-expanded") === "false");
});
document.addEventListener("keydown", ({ key }) => {
  if (key !== "Escape" || menu?.getAttribute("aria-expanded") !== "true") return;
  setMenu(false);
  menu.focus();
});

// --------------------------------------------------
// コピー
// --------------------------------------------------

/** 押したボタンの隣の文をコピーし、結果をボタンの文字と読み上げ用の名前に短く出す。 */
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
  const { textContent: label, ariaLabel } = button;
  button.addEventListener("click", async () => {
    const { copied, failed } = button.dataset;
    const text = button.parentElement!.querySelector("pre")!.textContent;
    const message = await navigator.clipboard.writeText(text).then(
      () => copied!,
      () => failed!,
    );
    button.textContent = message;
    button.ariaLabel = null;
    setTimeout(() => {
      button.textContent = label;
      button.ariaLabel = ariaLabel;
    }, 1500);
  });
}
