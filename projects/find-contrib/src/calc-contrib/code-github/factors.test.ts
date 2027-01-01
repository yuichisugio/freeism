/** @see ./factors.ts */
import { describe, expect, it } from "vite-plus/test";

import config from "./config.json" with { type: "json" };
import { KINDS, score } from "./factors.ts";

describe("種類", () => {
  it("仕様の19種類を、表の順に持つ", () => {
    expect(KINDS).toEqual([
      "pull_request",
      "co_author",
      "direct_commit",
      "opened_pull_request",
      "review",
      "pull_request_close",
      "issue",
      "completed_issue",
      "issue_close",
      "discussion",
      "discussion_answer",
      "release",
      "comment",
      "label",
      "assign",
      "reaction",
      "fork",
      "star",
      "watch",
    ]);
  });
});

describe("倍率", () => {
  const factors = (...args: Parameters<typeof score>) => score(...args).factors;

  it("作業量は、0なら0.5、20字を1行とみなした量が基準と同じなら1、多くても1.5を超えない", () => {
    const work = (lines: number, characters: number) =>
      factors("pull_request", { lines, characters }).work;
    expect(work(0, 0)).toBe(0.5);
    expect(work(75, 500)).toBe(1);
    expect(work(300, 0)).toBe(1.25);
    expect(work(1e9, 0)).toBeCloseTo(1.5, 6);
  });

  it("反応は、ないなら1、良い数で1.5まで上がり、悪い数で-0.5まで下がる", () => {
    const reaction = (good: number, bad: number) => factors("issue", { good, bad }).reaction;
    expect(reaction(0, 0)).toBe(1);
    expect(reaction(5, 0)).toBe(1.25);
    expect(reaction(0, 5)).toBe(0.25);
    expect(reaction(5, 5)).toBe(0.5);
    expect(reaction(1e9, 0)).toBeCloseTo(1.5, 6);
    expect(reaction(0, 1e9)).toBeCloseTo(-0.5, 6);
  });

  it("速さは、当日なら1.5、期間の半分なら1.25、期間を過ぎたら1にする", () => {
    const speed = (days: number) => factors("review", { days }).speed;
    expect([0, 15, 30, 31, 400].map(speed)).toEqual([1.5, 1.25, 1, 1, 1]);
  });

  it("時期は、リポジトリができた日なら1.5、5年後なら1.25、10年を過ぎたら1にする", () => {
    const period = (repositoryDays: number) => factors("fork", { repositoryDays }).period;
    expect([0, 1825, 3650, 9000].map(period)).toEqual([1.5, 1.25, 1, 1]);
  });

  it("状態は、config.jsonの値にし、書いていない状態は1にする", () => {
    const states = Object.entries(config.kinds.opened_pull_request.state);
    for (const [state, value] of states) {
      expect(factors("opened_pull_request", { state }).state).toBe(value);
    }
    expect(factors("opened_pull_request", { state: "UNKNOWN" }).state).toBe(1);
  });
});

describe("score", () => {
  it("倍率をすべて掛けて基本の点に掛け、使った量と倍率の内訳を返す", () => {
    const amounts = { lines: 300, characters: 0, good: 5, bad: 0, days: 15, repositoryDays: 1825 };
    expect(score("review", amounts)).toEqual({
      degree: 1.25 ** 4,
      points: 50 * 1.25 ** 4,
      factors: { work: 1.25, reaction: 1.25, speed: 1.25, period: 1.25 },
      amounts,
    });
  });

  it("種類に当てはまらない量と、分からない量の倍率を、項目ごと省く", () => {
    const amounts = { lines: 300, characters: 20, good: 5, bad: 5, days: 0, repositoryDays: 3650 };
    expect(Object.keys(score("label", amounts).factors)).toEqual(["speed", "period"]);
    expect(JSON.stringify(score("label", amounts).amounts)).toBe(
      '{"days":0,"repositoryDays":3650}',
    );
    expect(score("reaction", { repositoryDays: 3650 }).factors).toEqual({ period: 1 });
    expect(JSON.stringify(score("watch", amounts))).toBe(
      '{"degree":1,"points":1,"factors":{},"amounts":{}}',
    );
  });

  it("悪い反応が多ければ、点をマイナスにする", () => {
    const { points } = score("comment", { characters: 200, good: 0, bad: 20 });
    expect(points).toBeCloseTo(5 * (1 - 1.5 * (20 / 25)), 10);
    expect(points).toBeLessThan(0);
  });
});
