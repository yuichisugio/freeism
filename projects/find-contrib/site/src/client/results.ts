/**
 * 結果の例の操作。
 * 選んだ人の名前は、URLの#の後ろに置く。
 * @see ../components/Results.astro
 */
import type { KindId, Values } from "../lib/kinds.ts";
import type { Locale } from "../lib/locale.ts";
import { siteScripts } from "../lib/scripts.ts";
import { createView } from "../lib/view.ts";
import { fill } from "./play.ts";

const view = createView(document.documentElement.lang as Locale);
const result = document.querySelector<HTMLElement>("#result")!;
const script = siteScripts.find(({ folder }) => folder === result.dataset.script)!;

// --------------------------------------------------
// 表示
// --------------------------------------------------

const linkTo = (hash: string) => `a[href="${CSS.escape(hash)}"]`;

/**
 * 結果のHTMLを差し替え、押したものにフォーカスを残す。
 * 押したものが隠れたときは、代わりに見えているものへ移す。
 * 内訳から一覧へ戻るときは、見ていた人の行へ移す。
 */
const replace = (html: string, viewed = "") => {
  const pressed = document.activeElement as HTMLElement;
  const inside = result.contains(pressed);
  const same = linkTo(pressed.getAttribute("href") ?? "");

  result.innerHTML = html;
  if (!inside) return;
  for (const selector of [linkTo(viewed), same, ".back", ".place[aria-current]"]) {
    const element = result.querySelector<HTMLElement>(selector);
    element?.focus({ preventScroll: true });
    if (element && document.activeElement === element) return;
  }
};

/**
 * URLの名前の人を表示する。
 * 狭い画面では、一覧と内訳が入れ替わるので、結果の先頭を見せる。
 */
const show = (viewed = "") => {
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-other-language]")) {
    link.hash = location.hash;
  }
  replace(String(view.examples(script, location.hash.slice(1))), viewed);
  if (result.clientWidth <= 700) result.scrollIntoView();
};

// --------------------------------------------------
// 操作
// --------------------------------------------------

result.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("button, a");
  if (!target) return;

  const { kind, values } = target.dataset;
  if (kind) {
    fill(kind as KindId, JSON.parse(values!) as Values);
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.querySelector(".title")!.scrollIntoView({ behavior: smooth ? "smooth" : "auto" });
  } else if (target.matches(".back")) {
    event.preventDefault();
    const viewed = location.hash;
    // URLの名前を消す。ページは読み込み直さない。
    history.pushState(null, "", location.pathname);
    show(viewed);
  }
});

window.addEventListener("hashchange", () => show());

// このページでは#の後ろを名前に使うので、「本文へ移動」でURLを変えずに移る。
document.querySelector(".skip-link")!.addEventListener("click", (event) => {
  event.preventDefault();
  document.querySelector("main")!.focus();
});

if (location.hash) show();
