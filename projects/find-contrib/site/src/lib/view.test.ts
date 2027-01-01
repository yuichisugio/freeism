import { describe, expect, it } from "vite-plus/test";

import { measure, type KindId } from "./kinds.ts";
import { siteScripts, startValues } from "./scripts.ts";
import { createView } from "./view.ts";

const view = createView("ja");

describe("計算を試すところ", () => {
  /** 数字の欄に入れられる最大の数。なければ、いくつでも入れられる。 */
  const mostOf = (content: string, key: string) =>
    new RegExp(`<input id="${key}" type="number"[^>]*? max="(\\d+)"`).exec(content)?.[1];

  it("数字の欄は、星の平均だけを5までにし、ほかはバーの上限より大きい数も受け付ける", () => {
    const content = String(view.fields("extension", { users: 9000, stars: 4.5, ratings: 90 }));

    expect(["users", "stars", "ratings"].map((key) => mostOf(content, key))).toEqual([
      undefined,
      "5",
      undefined,
    ]);
    expect(content).toMatch(/type="range"[^>]* max="20000"/);
  });

  it("選択肢が2つならボタンで、多ければ一覧から選ぶ", () => {
    const few = String(view.fields("answer", { votes: 5, accepted: "yes" }));
    expect(few).toMatch(/data-option="yes" aria-pressed="true"/);
    expect(few).not.toContain("<select");

    const many = String(view.fields("library", { registry: "pypi", downloads: 1, stars: 1 }));
    expect(many.match(/<option /g)).toHaveLength(13);
    expect(many).toMatch(/<option value="pypi" selected>PyPI<\/option>/);
  });

  it("GitHubの活動は、種類に掛かる倍率の入力欄と計算だけを並べる", () => {
    const keysOf = (kind: KindId) => view.kinds[kind].inputs.map(({ key }) => key);
    const labelsOf = (kind: KindId) =>
      view.kinds[kind].rows(startValues(kind)).map(({ label }) => label);

    expect(keysOf("review")).toEqual(["lines", "characters", "good", "bad", "days", "years"]);
    expect(labelsOf("review")).toEqual(["基本の点", "作業量", "反応", "速さ", "時期"]);
    expect(keysOf("issue_close")).toEqual(["characters", "days", "years"]);
    expect(labelsOf("issue_close")).toEqual(["基本の点", "作業量", "速さ", "時期"]);
    expect(keysOf("fork")).toEqual(["years"]);
    expect(labelsOf("fork")).toEqual(["基本の点", "時期"]);
    expect(keysOf("watch")).toEqual([]);
    expect(labelsOf("watch")).toEqual(["基本の点"]);
  });

  it("重みの合計が、その依存先の重みより小さければ、その依存先だけに分ける", () => {
    const pointOf = (weight: number, total: number) =>
      measure(view.kinds.dependency, { points: 100, own: 0.5, weight, total }).point;

    expect(pointOf(3, 6)).toBe(25);
    expect(pointOf(3, 1)).toBe(50);
    expect(pointOf(0, 0)).toBe(0);
  });
});

describe("結果の例", () => {
  const script = siteScripts[0]!;

  it("点の高い順に並べる", () => {
    for (const one of siteScripts) {
      const points = [...String(view.examples(one)).matchAll(/<\/span><b>([\d,.]+)点<\/b><\/a>/g)].map(
        ([, value]) => Number(value!.replaceAll(",", "")),
      );
      expect(points).toHaveLength(one.examples.length);
      expect(points).toEqual(points.toSorted((a, b) => b - a));
    }
  });

  it("名前の大文字と小文字を区別せずに選び、狭い画面で内訳を開く", () => {
    const second = script.examples[1]!.name;
    const chosen = String(view.examples(script, second.toUpperCase()));
    expect(chosen).toContain(`<strong>${second}</strong>`);
    expect(chosen).toContain(`href="#${second}" aria-current="true"`);
    expect(chosen).toContain("data-opened");
  });

  it("いない名前では、1位を見せ、狭い画面では一覧のままにする", () => {
    const unknown = String(view.examples(script, "nobody"));
    expect(unknown).toContain(`<strong>${script.examples[0]!.name}</strong>`);
    expect(unknown).not.toContain("data-opened");
  });
});
