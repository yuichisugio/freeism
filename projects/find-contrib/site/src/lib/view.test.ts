import { describe, expect, it } from "vite-plus/test";

import type { TopEntry, UserResult } from "./data.ts";
import { siteScripts } from "./scripts.ts";
import { createView } from "./view.ts";

const view = createView("ja");
const languages = [
  { id: "php" as const, label: "PHP" },
  { id: "rust" as const, label: "Rust" },
];
const everything = { list: "people", language: "all" } as const;

/** 指定した数のOSSに参加した人。1つにつき1点を得る。 */
const userWith = (login: string, count: number): UserResult => ({
  login,
  rank: 120,
  points: count,
  byLanguage: { php: { rank: 7, points: count } },
  contributions: Array.from({ length: count }, (_, index) => ({
    language: "php",
    repository: `o/p${index}`,
    commits: 1,
    pullRequests: 0,
    issues: 0,
    points: 1,
    activity: 10,
    ossPoints: 10,
  })),
});
const top: TopEntry[] = [
  { rank: 1, login: "first", points: 50, repository: "o/x" },
  { rank: 2, login: "second", points: 40, repository: "o/y" },
];
const placesOf = (content: string) =>
  [...content.matchAll(/class="place" href="#([^"]+)"/g)].map(([, name]) => name);

describe("OSS全体の貢献者", () => {
  it("上位にいない人を選ぶと、その人を一覧の先頭に足し、全体と言語の順位を出す", () => {
    const content = String(view.people(top, userWith("other", 1), everything, languages, true));

    expect(placesOf(content)).toEqual(["other", "first", "second"]);
    expect(content).toMatch(/href="#other" aria-current="true"/);
    expect(content).toContain("全体 120位");
    expect(content).toContain("PHP 7位");
    expect(content).toContain("data-opened");
  });

  it("内訳は10件まで並べ、残りは件数と点の合計にする", () => {
    const content = String(view.people(top, userWith("first", 13), everything, languages, false));

    expect(content.match(/class="act"/g)).toHaveLength(10);
    expect(content).toContain("ほか3件のOSS");
    expect(content).toContain("<b>3点</b>");
    expect(placesOf(content)).toEqual(["first", "second"]);
  });
});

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
});

describe("結果の例", () => {
  const script = siteScripts[0]!;

  it("点の高い順に並べる", () => {
    for (const one of siteScripts.filter(({ examples }) => examples.length > 0)) {
      const points = [...String(view.examples(one)).matchAll(/<\/span><b>([\d,.]+)点<\/b><\/a>/g)].map(
        ([, value]) => Number(value!.replaceAll(",", "")),
      );
      expect(points).toHaveLength(one.examples.length);
      expect(points).toEqual(points.toSorted((a, b) => b - a));
    }
  });

  it("名前の大文字と小文字を区別せず、いない名前では1位を見せる", () => {
    const second = script.examples[1]!.name;
    expect(String(view.examples(script, second.toUpperCase()))).toContain(`<strong>${second}</strong>`);
    expect(String(view.examples(script, "nobody"))).toContain(`<strong>${script.examples[0]!.name}</strong>`);
  });
});

it("URLから入れた名前を、HTMLとして扱わない", () => {
  const content = String(view.unknown('<img src=x onerror="alert(1)">'));
  expect(content).not.toContain("<img");
  expect(content).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
});
