import { describe, expect, it } from "vite-plus/test";

import { calculate, type RankingResult } from "../commands/calculate.ts";
import { createAutomationFilter } from "../core/accounts.ts";
import { formula, noOverrides } from "../core/testing.ts";
import { redactSnapshot } from "./redact.ts";
import { sampleSnapshot } from "./sample.ts";
import type { Snapshot } from "./snapshot.ts";

/** 指定した人の点を返す。 */
function points({ people }: RankingResult, login: string): number {
  return people.find((person) => person.login === login)!.points;
}

/** 適用前の判定で自動化を見分けて、一覧の人を除く。 */
function redact(snapshot: Snapshot, logins: string[]): Snapshot {
  return redactSnapshot(snapshot, logins, createAutomationFilter(snapshot.accounts, noOverrides, formula));
}

/** 大文字と小文字の違う判定を、Bに付けた入力。 */
const judged = {
  ...sampleSnapshot,
  accounts: [...sampleSnapshot.accounts, { login: "B", id: 2, verdict: "human" as const, reason: "人" }],
};

describe("redactSnapshot", () => {
  it("非表示の人を消し、ほかの人の点を変えない", () => {
    const before = calculate(judged, formula, noOverrides);
    const redacted = redact(judged, ["b"]);
    const after = calculate(redacted, formula, noOverrides);

    expect(JSON.stringify([...redacted.activities.values()])).not.toContain('"login":"B"');
    expect(redacted.accounts.map((a) => a.login)).toEqual(["release-bot"]);
    expect(after.people.map((person) => person.login)).toEqual(["A"]);
    expect(points(after, "A")).toBeCloseTo(points(before, "A"), 9);
    expect(after.hidden).toBeCloseTo(points(before, "B"), 9);
  });

  it("すでにある非表示の件数に足し、2回適用しても変わらず、元の入力を変えない", () => {
    const original = structuredClone(sampleSnapshot);

    const once = redact(sampleSnapshot, ["a"]);
    const twice = redact(redact(once, ["a"]), ["b"]);

    expect(once.activities.get("o/x")!.hidden).toEqual({ commits: 8, pullRequests: 1, issues: 2 });
    expect(redact(once, ["A"])).toEqual(once);
    expect(twice.activities.get("o/x")!.hidden).toEqual({ commits: 14, pullRequests: 1, issues: 2 });
    expect(twice.activities.get("o/y")!.hidden).toEqual({ commits: 81, pullRequests: 0, issues: 0 });
    expect(sampleSnapshot).toEqual(original);
  });

  it("一覧を適用した印を、空の一覧でも付ける", () => {
    const unapplied = { ...sampleSnapshot, manifest: { ...sampleSnapshot.manifest, hiddenListApplied: false } };

    expect(redact(unapplied, []).manifest.hiddenListApplied).toBe(true);
    expect(unapplied.manifest.hiddenListApplied).toBe(false);
  });

  it("自動化と判定された人は非表示の件数へ足さずに消し、ほかの人の点を変えない", () => {
    const misjudged = {
      ...sampleSnapshot,
      accounts: [...sampleSnapshot.accounts, { login: "B", id: 2, verdict: "automation" as const, reason: "機械" }],
    };
    const before = calculate(misjudged, formula, noOverrides);
    const redacted = redact(misjudged, ["b"]);
    const after = calculate(redacted, formula, noOverrides);

    expect(JSON.stringify([...redacted.activities.values()])).not.toContain('"login":"B"');
    expect(redacted.activities.get("o/x")!.hidden).toEqual({ commits: 0, pullRequests: 0, issues: 0 });
    expect(points(after, "A")).toBeCloseTo(points(before, "A"), 9);
    expect(after.hidden).toBe(0);
    expect(after.automation.map(({ login }) => login)).toEqual(["release-bot"]);
  });
});
