/**
 * 計算を試すところの操作。
 * @see ../components/Play.astro
 */
import { measure, type KindId, type Row, type Values } from "../lib/kinds.ts";
import type { Locale } from "../lib/locale.ts";
import { startValues } from "../lib/scripts.ts";
import { createView } from "../lib/view.ts";

const view = createView(document.documentElement.lang as Locale);
const play = document.querySelector<HTMLElement>(".play")!;
const [total, inputs, calculation] = [".total", ".inputs", ".calc"].map(
  (selector) => play.querySelector<HTMLElement>(selector)!,
) as [HTMLElement, HTMLElement, HTMLElement];
/** 作業の種類の一覧。種類が1つなら、ない。 */
const chooser = document.querySelector<HTMLSelectElement>("#kind");

let kind = play.dataset.kind as KindId;
let values = JSON.parse(play.dataset.values!) as Values;
let shown: Row[] = measure(view.kinds[kind], values).rows;

/** 点と計算を描き、値が変わった行だけを光らせる。 */
const drawAnswer = () => {
  const { rows } = measure(view.kinds[kind], values);
  total.innerHTML = String(view.total(kind, values));
  calculation.innerHTML = String(view.calculation(rows, shown));
  shown = rows;
};

/** 作業の種類と量を入れ替える。 */
export const fill = (nextKind: KindId, nextValues: Values) => {
  kind = nextKind;
  values = { ...nextValues };
  shown = measure(view.kinds[kind], values).rows;
  inputs.innerHTML = String(view.fields(kind, values));
  if (chooser) chooser.value = kind;
  drawAnswer();
};

/** 種類を変えても、同じ入力欄の量は残す。 */
chooser?.addEventListener("change", () => {
  const next = chooser.value as KindId;
  fill(next, { ...startValues(next), ...values });
});

inputs.addEventListener("click", ({ target }) => {
  const button = (target as HTMLElement).closest<HTMLButtonElement>("[data-option]");
  if (!button) return;
  values[button.dataset.key!] = button.dataset.option!;
  for (const one of button.parentElement!.children) {
    one.setAttribute("aria-pressed", String(one === button));
  }
  drawAnswer();
});

/**
 * バーと数字の、動かしていない方と、バーの塗りをそろえる。
 * バーの上限より大きい数を入れたら、バーの上限をその数まで広げる。
 */
inputs.addEventListener("input", ({ target }) => {
  const input = target as HTMLInputElement | HTMLSelectElement;
  const key = input.dataset.key!;
  if (input instanceof HTMLSelectElement) {
    values[key] = input.value;
    drawAnswer();
    return;
  }

  const [number, range] = ["number", "range"].map(
    (type) => inputs.querySelector<HTMLInputElement>(`input[type="${type}"][data-key="${key}"]`)!,
  ) as [HTMLInputElement, HTMLInputElement];
  const value = Math.min(Math.max(Number(input.value), 0), Number(number.max || Infinity));
  values[key] = value;
  if (input === number) {
    range.max = String(Math.max(Number(range.dataset.limit), value));
    range.value = String(value);
  } else {
    number.value = String(value);
  }
  range.style.setProperty("--fill", `${(value / Number(range.max)) * 100}%`);
  drawAnswer();
});
/** 範囲の外の数字は、入力を終えたときに、計算に使った数へ直す。 */
inputs.addEventListener("change", ({ target }) => {
  const input = target as HTMLInputElement;
  input.value = String(values[input.dataset.key!]);
});
