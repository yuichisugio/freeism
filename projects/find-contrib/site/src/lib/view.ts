/**
 * 計算を試すところと結果の、HTMLの組み立て。
 * 最初の表示はビルド時に、操作した後の表示はブラウザで、同じ関数から作る。
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md スクリプトのページ
 * @see ./view.test.ts
 */
import type { Language } from "../../../src/oss-contributor-ranking/core/types.ts";
import type { OssEntry, Summary, TopEntry, UserContribution, UserResult } from "./data.ts";
import { formatNumber, formatPoints, roundPoints } from "./format.ts";
import { html, type Html } from "./html.ts";
import { kindsOf, measure, type KindId, type Row, type Values } from "./kinds.ts";
import { speaker, type Locale } from "./locale.ts";
import { scriptGroups, type Deed, type SiteScript } from "./scripts.ts";

/** 内訳に並べるOSSの、最大の件数。 */
const DEED_COUNT = 10;
/** ボタンを横に並べて選ばせる、選択肢の最大の数。多ければ、一覧から選ばせる。 */
const BUTTON_COUNT = 3;
/** 内訳に並べる、言語別の順位の最大の件数。 */
const LANGUAGE_RANK_COUNT = 3;

/** 順位に並べる1行。 */
type Place = { name: string; rank: number; points: number; note: string };
/** 選んだ人やOSSの内訳。othersは、載せていない作業の件数と点。 */
export type Detail = {
  name: string;
  points: number;
  deeds: Deed[];
  ranks: string[];
  url?: string;
  others?: { count: number; points: number };
};
/** 結果の絞り込み。 */
export type Filter = { list: "people" | "oss"; language: "all" | Language };
/** 絞り込みに出す言語。 */
export type LanguageChoice = Pick<Summary["languages"][number], "id" | "label">;

/** 参加したOSSの結果を、計算を試すところの量にする。OSSの点は、入力欄に収まる桁にする。 */
export const shareValues = ({ commits, pullRequests, issues, ossPoints, activity }: UserContribution): Values => ({
  commits,
  pullRequests,
  issues,
  ossPoints: ossPoints < 1 ? Number(ossPoints.toPrecision(3)) : Math.round(ossPoints * 100) / 100,
  activity,
});

const icon = (path: Html) => html`<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;

/** 言語に合わせて、HTMLを組み立てる関数の組を作る。 */
export function createView(locale: Locale) {
  const say = speaker(locale);
  const kinds = kindsOf(locale);
  const unit = say("点", " pts");
  const signed = ({ sign, value }: Row) => `${sign} ${formatNumber(value)}`;

  // --------------------------------------------------
  // 計算を試すところ
  // --------------------------------------------------

  /** 量の入力欄。上限より大きい量を入れたときは、上限をその量まで広げる。 */
  const fields = (kind: KindId, values: Values) =>
    html`${kinds[kind].inputs.map((input) => {
      const value = values[input.key]!;
      if ("options" in input && Object.keys(input.options).length > BUTTON_COUNT) {
        return html`<div class="field"><label for="${input.key}">${input.label}</label><select id="${input.key}" data-key="${input.key}">${Object.entries(input.options).map(
          ([option, label]) =>
            html`<option value="${option}"${option === value && html` selected`}>${label}</option>`,
        )}</select></div>`;
      }
      if ("options" in input) {
        return html`<div class="field"><span>${input.label}</span><div class="switch" role="group" aria-label="${input.label}">${Object.entries(input.options).map(
          ([option, label]) =>
            html`<button type="button" data-key="${input.key}" data-option="${option}" aria-pressed="${String(option === value)}">${label}</button>`,
        )}</div></div>`;
      }
      const limit = Math.max(input.limit, Number(value));
      return html`<div class="field"><label for="${input.key}">${input.label}</label><span class="number"><input id="${input.key}" type="number" inputmode="decimal" min="0"${input.capped ? html` max="${limit}"` : ""} step="any" value="${value}" data-key="${input.key}"><span>${input.unit}</span></span><input type="range" min="0" max="${limit}" step="${input.step ?? (Number.isInteger(value) ? 1 : "any")}" value="${value}" style="--fill:${(Number(value) / limit) * 100}%" data-key="${input.key}" data-limit="${input.limit}" aria-label="${input.label}"></div>`;
    })}`;

  const total = (kind: KindId, values: Values) =>
    html`<span>${kinds[kind].did}</span><output>${formatNumber(measure(kinds[kind], values).point)}<small>${unit}</small></output>`;

  /** 計算の行。beforeを渡すと、値が変わった行に印を付ける。 */
  const calculation = (rows: Row[], before: Row[] = rows) =>
    html`<ul>${rows.map(
      (row, index) =>
        html`<li class="${row.value === before[index]?.value ? "" : "changed"}"><span>${row.label}</span><span>${row.work}</span><b>${signed(row)}</b></li>`,
    )}</ul>`;

  // --------------------------------------------------
  // 結果
  // --------------------------------------------------

  const placeRow = ({ name, rank, points, note }: Place) =>
    html`<span class="rank">${rank}</span><span><b>${name}</b><small>${note}</small></span><b>${formatPoints(roundPoints(points), locale)}</b>`;

  /** 1つの作業を、要素ごとに1行ずつ並べる。押すと、その量が計算を試すところに入る。 */
  const deed = ({ kind, values, name }: Deed) => {
    const { rows, point } = measure(kinds[kind], values);
    return html`<button type="button" class="act" data-kind="${kind}" data-values="${JSON.stringify(values)}"><b class="deed"><span>${name ?? kinds[kind].did}</span><span>${formatPoints(point, locale)}</span></b>${rows.map(
      (row) =>
        html`<span class="element"><span>${row.label}</span><span>${row.seen}</span><b>${signed(row)}</b></span>`,
    )}</button>`;
  };

  const person = ({ name, points, deeds, ranks, url, others }: Detail) =>
    html`<div class="person"><div class="who">${
      url ? html`<a href="${url}">${name}</a>` : html`<strong>${name}</strong>`
    }<output>${formatNumber(roundPoints(points))}<small>${unit}</small></output>${
      ranks.length > 0 && html`<ul>${ranks.map((rank) => html`<li>${rank}</li>`)}</ul>`
    }</div>${deeds.map(deed)}${
      others &&
      html`<p class="others"><span>${say(`ほか${formatNumber(others.count)}件のOSS`, `${formatNumber(others.count)} more ${others.count === 1 ? "project" : "projects"}`)}</span><b>${formatPoints(roundPoints(others.points), locale)}</b></p>`
    }</div>`;

  /**
   * 左に順位、右に選んだ人やOSSの内訳を並べる。
   * openedは、狭い画面で内訳の方を見せることを表す。
   */
  const split = (places: Place[], detail: Detail, opened: boolean) =>
    html`<div class="split"${opened && html` data-opened`}><ol class="places">${places.map(
      (place) =>
        html`<li><a class="place" href="#${encodeURIComponent(place.name)}"${place.name === detail.name && html` aria-current="true"`}>${placeRow(place)}</a></li>`,
    )}</ol><div class="detail"><a class="back" href="#">${icon(html`<path d="M15 5l-7 7l7 7"/>`)}${say("一覧へ戻る", "Back to the list")}</a>${person(detail)}</div></div>`;

  /** 結果の例。nameの人がいなければ、1位の内訳を見せる。 */
  const examples = ({ examples: people }: SiteScript, name = "") => {
    const details = people.map((one): Detail => ({
      ...one,
      ranks: [],
      points: one.deeds.reduce((sum, { kind, values }) => sum + measure(kinds[kind], values).point, 0),
    }));
    const places = details.map(({ name: login, points, deeds }, index): Place => ({
      name: login,
      points,
      rank: index + 1,
      note:
        deeds.length > 1
          ? say(`${deeds.length}つの作業`, `${deeds.length} activities`)
          : kinds[deeds[0]!.kind].did,
    }));
    const chosen = details.find((one) => one.name.toLowerCase() === name.toLowerCase());
    return split(places, chosen ?? details[0]!, chosen !== undefined);
  };

  /** OSS全体の貢献者の、選んだ人の内訳。 */
  const userDetail = (user: UserResult, languages: LanguageChoice[]): Detail => {
    const { login, points, contributions } = user;
    const shown = contributions.slice(0, DEED_COUNT);
    const rest = contributions.slice(DEED_COUNT);
    const languageRanks = languages
      .flatMap(({ id, label }) => {
        const score = user.byLanguage[id];
        return score ? [{ label, ...score }] : [];
      })
      .toSorted((a, b) => b.points - a.points)
      .slice(0, LANGUAGE_RANK_COUNT);

    return {
      name: login,
      points,
      url: `https://github.com/${encodeURIComponent(login)}`,
      ranks: [{ label: say("全体", "Overall"), rank: user.rank }, ...languageRanks].map(({ label, rank }) =>
        say(`${label} ${formatNumber(rank)}位`, `${label} #${formatNumber(rank)}`),
      ),
      deeds: shown.map((contribution) => ({
        kind: "share",
        name: contribution.repository,
        values: shareValues(contribution),
      })),
      ...(rest.length > 0 && {
        others: { count: rest.length, points: rest.reduce((sum, one) => sum + one.points, 0) },
      }),
    };
  };

  /** 人の順位。選んだ人が上位にいなければ、先頭に足す。 */
  const people = (
    top: TopEntry[],
    user: UserResult,
    { language }: Filter,
    languages: LanguageChoice[],
    opened: boolean,
  ) => {
    const places = top.map(({ login, rank, points, repository }): Place => ({
      name: login,
      rank,
      points,
      note: repository,
    }));
    if (!top.some(({ login }) => login === user.login)) {
      const { rank, points } = language === "all" ? user : user.byLanguage[language]!;
      places.unshift({ name: user.login, rank, points, note: user.contributions[0]!.repository });
    }
    return split(places, userDetail(user, languages), opened);
  };

  /** OSSの順位。 */
  const oss = (entries: OssEntry[]) =>
    html`<ol class="places">${entries.map(
      ({ repository, points, directDependents }, index) =>
        html`<li><a class="place" href="https://github.com/${repository}">${placeRow({
          name: repository,
          rank: index + 1,
          points,
          note: say(
            `${formatNumber(directDependents)}個のパッケージが利用`,
            `Used by ${formatNumber(directDependents)} packages`,
          ),
        })}</a></li>`,
    )}</ol>`;

  /** 人とOSS、言語を選ぶボタン。 */
  const filters = (filter: Filter, languages: LanguageChoice[]) => {
    const button = (key: keyof Filter, value: string, label: string) =>
      html`<button type="button" data-filter="${key}" data-value="${value}" aria-pressed="${String(filter[key] === value)}">${label}</button>`;
    return html`<div class="filters"><div class="switch" role="group" aria-label="${say("順位の対象", "What to rank")}">${scriptGroups.map(
      ({ target, label }) => button("list", target, label[locale]),
    )}</div><div class="chips" role="group" aria-label="${say("言語", "Language")}">${button("language", "all", say("すべて", "All"))}${languages.map(({ id, label }) => button("language", id, label))}</div></div>`;
  };

  // --------------------------------------------------
  // 検索の知らせ
  // --------------------------------------------------

  /** 見つからない名前と、考えられる理由。 */
  const unknown = (name: string) =>
    html`<b>${say(`「${name}」は見つかりませんでした`, `“${name}” was not found`)}</b><ul>${[
      say("活動したOSSが、対象に入っていない", "The projects you worked on are not included"),
      say(
        "コミットのメールアドレスがGitHubに登録されておらず、GitHub名と結び付かない",
        "The email address on your commits is not registered with GitHub, so they are not linked to a username",
      ),
      say(
        "依頼を受けて非表示にしている、または、自動化アカウントと判定されている",
        "The account is hidden on request, or was judged to be automated",
      ),
    ].map((reason) => html`<li>${reason}</li>`)}</ul>`;

  const failed = () =>
    html`<b>${say(
      "結果を読み込めませんでした。少し待ってから、もう一度お試しください。",
      "The results could not be loaded. Please wait a moment and try again.",
    )}</b>`;

  return { kinds, fields, total, calculation, examples, people, oss, filters, unknown, failed };
}
