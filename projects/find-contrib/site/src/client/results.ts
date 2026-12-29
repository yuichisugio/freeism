/**
 * 結果の操作。
 * 選んだ人の名前は、URLの#の後ろに置く。
 * @see ../components/Results.astro
 */
import type { OssEntry, TopEntry } from "../lib/data.ts";
import type { KindId, Values } from "../lib/kinds.ts";
import type { Locale } from "../lib/locale.ts";
import { siteScripts } from "../lib/scripts.ts";
import { fetchData, fetchUser, loginFromHash } from "../lib/user-lookup.ts";
import { normalizeLogin } from "../lib/user-shard.ts";
import { createView, type Filter, type LanguageChoice } from "../lib/view.ts";
import { fill } from "./play.ts";

const view = createView(document.documentElement.lang as Locale);
const result = document.querySelector<HTMLElement>("#result")!;
const status = document.querySelector<HTMLElement>(".unknown");
const script = siteScripts.find(({ folder }) => folder === result.dataset.script)!;
/** 実際の結果を見せるときの、絞り込みに出す言語。結果の例では空になる。 */
const languages = JSON.parse(result.dataset.languages ?? "[]") as LanguageChoice[];
const everything: Filter = { list: "people", language: "all" };
let filter = everything;

// --------------------------------------------------
// 表示
// --------------------------------------------------

const linkTo = (hash: string) => `a[href="${CSS.escape(hash)}"]`;
/** 順位の一覧が見えているときの、スクロールの位置。狭い画面では、内訳を見せる間は隠れる。 */
let listTop = 0;

/** 順位の一覧の位置を保つ。行が見えなくなるときだけ、行が見える位置までずらす。 */
const showRow = (row: HTMLElement | null) => {
  const list = result.querySelector<HTMLElement>(".places")!;
  const start = row?.offsetTop ?? 0;
  const end = start + (row?.offsetHeight ?? 0);
  list.scrollTop = Math.max(Math.min(listTop, start), end - list.clientHeight);
};

/**
 * 結果のHTMLを差し替え、押したものにフォーカスを残す。
 * 押したものが隠れたときは、代わりに見えているものへ移す。
 * 内訳から一覧へ戻るときは、見ていた人の行へ移す。
 */
const replace = (html: string, viewed = "") => {
  const pressed = document.activeElement as HTMLElement;
  const inside = result.contains(pressed);
  const { filter: key, value } = pressed.dataset;
  const same = key
    ? `[data-filter="${key}"][data-value="${value}"]`
    : linkTo(pressed.getAttribute("href") ?? "");
  const list = result.querySelector<HTMLElement>(".places")!;
  if (list.offsetParent) listTop = list.scrollTop;
  const chipsLeft = result.querySelector(".chips")?.scrollLeft ?? 0;

  result.innerHTML = html;
  const chips = result.querySelector(".chips");
  if (chips) chips.scrollLeft = chipsLeft;
  showRow(result.querySelector(linkTo(viewed)) ?? result.querySelector(".place[aria-current]"));
  if (!inside) return;
  for (const selector of [linkTo(viewed), same, ".back", ".place[aria-current]"]) {
    const element = result.querySelector<HTMLElement>(selector);
    element?.focus({ preventScroll: true });
    if (element && document.activeElement === element) return;
  }
};

/**
 * 絞り込みとURLの名前に合う、実際の結果を取得する。
 * ブラウザの「戻る」で、今の絞り込みに載らない人へ戻ったときは、絞り込みを外す。
 */
const loadRanking = async (login: string) => {
  const found = login ? await fetchUser(login) : null;
  const { list, language } = filter;
  const fits = !found || (list === "people" && (language === "all" || found.byLanguage[language]));
  const shown = fits ? filter : everything;
  const missing = login !== "" && !found;
  const filters = view.filters(shown, languages);
  if (shown.list === "oss") {
    const entries = await fetchData<OssEntry[]>(`oss/${shown.language}.json`);
    return { shown, missing, html: `${filters}${view.oss(entries)}` };
  }

  const top = await fetchData<TopEntry[]>(`top/${shown.language}.json`);
  const user = found ?? (await fetchUser(top[0]!.login))!;
  return { shown, missing, html: `${filters}${view.people(top, user, shown, languages, found !== null)}` };
};

/** 描き始めた回数。取得を待つ間に別のものを選んだときは、古い方を捨てる。 */
let latest = 0;
const draw = async (viewed = "") => {
  const login = loginFromHash(location.hash);
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-other-language]")) {
    link.hash = location.hash;
  }
  if (!status) {
    replace(String(view.examples(script, login)), viewed);
    return;
  }

  const turn = ++latest;
  try {
    const { shown, missing, html } = await loadRanking(login);
    if (turn !== latest) return;
    filter = shown;
    replace(html, viewed);
    status.innerHTML = missing ? String(view.unknown(login)) : "";
  } catch {
    if (turn === latest) status.innerHTML = String(view.failed());
  }
};

/**
 * 選んだ人を表示する。
 * 狭い画面では、一覧と内訳が入れ替わるので、結果の先頭を見せる。
 */
const show = async (viewed = "") => {
  await draw(viewed);
  if (status?.hasChildNodes()) status.scrollIntoView({ block: "nearest" });
  else if (result.clientWidth <= 700) result.scrollIntoView();
};

// --------------------------------------------------
// 操作
// --------------------------------------------------

/** URLの名前を消す。ページは読み込み直さない。 */
const clearName = () => history.pushState(null, "", location.pathname);

result.addEventListener("click", async (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("button, a");
  if (!target) return;

  const { filter: key, value, kind, values } = target.dataset;
  if (key) {
    filter = { ...filter, [key]: value };
    if (location.hash) clearName();
    await draw();
  } else if (kind) {
    fill(kind as KindId, JSON.parse(values!) as Values);
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.querySelector(".title")!.scrollIntoView({ behavior: smooth ? "smooth" : "auto" });
  } else if (target.matches(".back")) {
    event.preventDefault();
    const viewed = location.hash;
    clearName();
    await show(viewed);
  } else if (target.getAttribute("href") === location.hash) {
    // 読み込みに失敗した人をもう一度押したときは、URLが変わらない。
    await show();
  }
});

document.querySelector<HTMLFormElement>(".search")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const login = normalizeLogin(document.querySelector<HTMLInputElement>("#github-name")!.value);
  if (!login) return;
  filter = everything;
  // 同じ名前をもう一度調べたときは、URLが変わらない。
  if (loginFromHash(location.hash) === login) await show();
  else location.hash = encodeURIComponent(login);
});

window.addEventListener("hashchange", () => show());

// このページでは#の後ろを名前に使うので、「本文へ移動」でURLを変えずに移る。
document.querySelector(".skip-link")!.addEventListener("click", (event) => {
  event.preventDefault();
  document.querySelector("main")!.focus();
});

if (location.hash) void show();
