import { describe, expect, it } from "vite-plus/test";

import overridesJson from "../config/overrides.json";
import { createAutomationFilter, isSuspiciousName, judgeSuspicious, judgeTop } from "./accounts.ts";
import { formula, noOverrides } from "./testing.ts";
import type { AccountVerdict, Overrides } from "./types.ts";

describe("isSuspiciousName", () => {
  it.each([
    ["renovate-bot", true],
    ["Bot-Runner", true],
    ["k8s_bots_x", true],
    ["gopherbot", true],
    ["Talbot", true],
    ["k8s-ci-robot-2", true],
    ["my-autoroll-x", true],
    ["acme-ci", true],
    ["ci-user", true],
    ["aws-machine", true],
    ["azure-automation", true],
    ["dtolnay", false],
    ["botanist", false],
    ["cicero", false],
  ])("%s が自動化風の名前か", (login, expected) => expect(isSuspiciousName(login, formula)).toBe(expected));
});

describe("judgeSuspicious", () => {
  it.each([
    [{ id: 1, name: "Jane Talbot", bio: null }, "human"],
    [{ id: 1, name: "Yann Thébot", bio: null }, "human"],
    [{ id: 1, name: "Yann Thébot".normalize("NFD"), bio: null }, "human"],
    [{ id: 1, name: null, bio: "I study botany and write chatbots" }, "human"],
    [{ id: 1, name: "Release Bot", bio: null }, "automation"],
    [{ id: 1, name: null, bio: "Machine user for CI" }, "automation"],
    [{ id: 1, name: null, bio: "リリース用のbotです" }, "automation"],
    [{ id: 1, name: "", bio: "" }, "automation"],
    [{ id: 1, name: null, bio: null }, "automation"],
    [null, "automation"],
  ])("自動化風の名前の %o を判定する", (profile, verdict) =>
    expect(judgeSuspicious(profile, formula).verdict).toBe(verdict),
  );

  it("理由は一致した語を示し、名前や自己紹介の本文を含めない", () => {
    expect(judgeSuspicious({ id: 1, name: "Jane", bio: "A Machine User of Acme" }, formula).reason).toBe(
      "自己紹介に『machine user』がある",
    );
    expect(judgeSuspicious({ id: 1, name: "Acme Bot", bio: null }, formula).reason).toBe(
      "名前に『bot』がある",
    );
    expect(judgeSuspicious(null, formula).reason).toBe("プロフィールが見つからない");
  });
});

describe("judgeTop", () => {
  it("上位の人は、プロフィールが見つからなくても人とみなす", () => {
    expect(judgeTop(null, formula).verdict).toBe("human");
    expect(judgeTop({ id: 1, name: "X", bio: "I am a bot" }, formula).verdict).toBe("automation");
    expect(judgeTop({ id: 1, name: "X", bio: "I write bots" }, formula).verdict).toBe("human");
  });

  it("名前の語と、空のプロフィールでは除外しない", () => {
    expect(judgeTop({ id: 1, name: "Service Account", bio: null }, formula).verdict).toBe("human");
    expect(judgeTop({ id: 1, name: "", bio: "" }, formula).verdict).toBe("human");
  });
});

describe("createAutomationFilter", () => {
  const verdict = (login: string, value: AccountVerdict["verdict"]): AccountVerdict => ({
    login,
    id: 1,
    verdict: value,
    reason: "",
  });

  it("上書きは、判定の結果より優先し、大文字と小文字を区別しない", () => {
    const isAutomation = createAutomationFilter(
      [verdict("nice-bot", "automation")],
      {
        ...noOverrides,
        human: [{ login: "Nice-Bot", reason: "" }],
        automation: [{ login: "web-flow", reason: "" }],
      },
      formula,
    );

    expect(["nice-bot", "Web-Flow", "dependabot[bot]"].map(isAutomation)).toEqual([false, true, true]);
  });

  it("判定の名前は大文字と小文字を区別せず、判定のない普通の名前は人とみなす", () => {
    const isAutomation = createAutomationFilter(
      [verdict("Acme-CI", "automation"), verdict("Talbot", "human")],
      noOverrides,
      formula,
    );

    expect(["acme-ci", "talbot", "dtolnay"].map(isAutomation)).toEqual([true, false, false]);
  });

  it("自動化風の名前に判定がなければ止める", () => {
    expect(() => createAutomationFilter([], noOverrides, formula)("new-bot")).toThrow("new-bot");
  });

  it("設定の一覧は、名前から分からない既知の自動化アカウントを除外する", () => {
    const isAutomation = createAutomationFilter([], overridesJson as Overrides, formula);
    const known = ["web-flow", "Copilot", "claude", "cursoragent", "actions-user", "bors", "rust-highfive"];

    expect(known.filter((login) => !isAutomation(login))).toEqual([]);
  });
});
