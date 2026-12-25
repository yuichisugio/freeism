import { describe, expect, it } from "vite-plus/test";

import { calculate, type RankingResult } from "../commands/calculate.ts";
import { formula, noOverrides } from "../core/testing.ts";
import { redactSnapshot } from "./redact.ts";
import { sampleSnapshot } from "./sample.ts";

/** 指定した人の点を返す。 */
function points({ people }: RankingResult, login: string): number {
  return people.find((person) => person.login === login)!.points;
}

/** 大文字と小文字の違う判定を、Bに付けた入力。 */
const judged = {
  ...sampleSnapshot,
  accounts: [...sampleSnapshot.accounts, { login: "B", id: 2, verdict: "human" as const, reason: "人" }],
};

describe("redactSnapshot", () => {
  it("非表示の人を消し、ほかの人の点を変えない", () => {
    const before = calculate(judged, formula, noOverrides);
    const redacted = redactSnapshot(judged, ["b"]);
    const after = calculate(redacted, formula, noOverrides);

    expect(JSON.stringify([...redacted.activities.values()])).not.toContain('"login":"B"');
    expect(redacted.accounts.map((a) => a.login)).toEqual(["release-bot"]);
    expect(after.people.map((person) => person.login)).toEqual(["A"]);
    expect(points(after, "A")).toBeCloseTo(points(before, "A"), 9);
    expect(after.hidden).toBeCloseTo(points(before, "B"), 9);
  });

  it("すでにある非表示の件数に足し、2回適用しても変わらず、元の入力を変えない", () => {
    const original = structuredClone(sampleSnapshot);

    const once = redactSnapshot(sampleSnapshot, ["a"]);
    const twice = redactSnapshot(redactSnapshot(once, ["a"]), ["b"]);

    expect(once.activities.get("o/x")!.hidden).toEqual({ commits: 8, pullRequests: 1, issues: 2 });
    expect(redactSnapshot(once, ["A"])).toEqual(once);
    expect(twice.activities.get("o/x")!.hidden).toEqual({ commits: 14, pullRequests: 1, issues: 2 });
    expect(twice.activities.get("o/y")!.hidden).toEqual({ commits: 81, pullRequests: 0, issues: 0 });
    expect(sampleSnapshot).toEqual(original);
  });
});
