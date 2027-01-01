/**
 * 計算を試すところと結果の例の、HTMLの組み立て。
 * 最初の表示はビルド時に、操作した後の表示はブラウザで、同じ関数から作る。
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md スクリプトのページ
 * @see ./view.test.ts
 */
import { formatNumber, formatPoints, roundPoints } from "./format.ts";
import { html, type Html } from "./html.ts";
import { kindsOf, measure, type KindId, type Row, type Values } from "./kinds.ts";
import { speaker, type Locale } from "./locale.ts";
import type { Deed, SiteScript } from "./scripts.ts";

/** ボタンを横に並べて選ばせる、選択肢の最大の数。多ければ、一覧から選ばせる。 */
const BUTTON_COUNT = 3;

/** 順位に並べる1行。 */
type Place = { name: string; rank: number; points: number; note: string };
/** 選んだ人やOSSの内訳。 */
type Detail = { name: string; points: number; deeds: Deed[] };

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
  // 結果の例
  // --------------------------------------------------

  const placeRow = ({ name, rank, points, note }: Place) =>
    html`<span class="rank">${rank}</span><span><b>${name}</b><small>${note}</small></span><b>${formatPoints(roundPoints(points), locale)}</b>`;

  /** 1つの作業を、要素ごとに1行ずつ並べる。押すと、その量が計算を試すところに入る。 */
  const deed = ({ kind, values }: Deed) => {
    const { rows, point } = measure(kinds[kind], values);
    return html`<button type="button" class="act" data-kind="${kind}" data-values="${JSON.stringify(values)}"><b class="deed"><span>${kinds[kind].did}</span><span>${formatPoints(point, locale)}</span></b>${rows.map(
      (row) =>
        html`<span class="element"><span>${row.label}</span><span>${row.seen}</span><b>${signed(row)}</b></span>`,
    )}</button>`;
  };

  const person = ({ name, points, deeds }: Detail) =>
    html`<div class="person"><div class="who"><strong>${name}</strong><output>${formatNumber(roundPoints(points))}<small>${unit}</small></output></div>${deeds.map(deed)}</div>`;

  /**
   * 左に順位、右に選んだ人やOSSの内訳を並べる。
   * openedは、狭い画面で内訳の方を見せることを表す。
   */
  const split = (places: Place[], detail: Detail, opened: boolean) =>
    html`<div class="split"${opened && html` data-opened`}><ol class="places">${places.map(
      (place) =>
        html`<li><a class="place" href="#${place.name}"${place.name === detail.name && html` aria-current="true"`}>${placeRow(place)}</a></li>`,
    )}</ol><div class="detail"><a class="back" href="#">${icon(html`<path d="M15 5l-7 7l7 7"/>`)}${say("一覧へ戻る", "Back to the list")}</a>${person(detail)}</div></div>`;

  /** 結果の例。nameの人がいなければ、1位の内訳を見せる。 */
  const examples = ({ examples: people }: SiteScript, name = "") => {
    const details = people.map((one): Detail => ({
      ...one,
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

  return { kinds, fields, total, calculation, examples };
}
