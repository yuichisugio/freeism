import { describe, expect, it } from "vite-plus/test";

import { listCell, type ListSettings } from "./list-view.ts";

const settings: ListSettings = {
  language: { php: "PHP" },
  reason: { "low-usage": "利用とスターが少ない" },
  byOverride: "手動",
};

describe("listCell", () => {
  it.each([
    ["language", { language: "php" }, "PHP"],
    ["repository", { repository: "o/x" }, "o/x"],
    ["reason", { reason: "low-usage" }, "利用とスターが少ない"],
    ["directDependents", { directDependents: 12345 }, "12,345"],
    ["activity", { activity: 542.5 }, "542.5"],
    ["containment", { containment: 0.987 }, "98.7%"],
    // 上書きで統合したものには、重なりの割合がない。
    ["containment", { containment: null }, "手動"],
    ["package", { package: "left-pad" }, "left-pad"],
    // 上書きで除外したリポジトリには、パッケージ名がない。
    ["package", { package: null }, "–"],
    // GitHubに対応付けられなかったものは、パッケージ名をnameに持つ。
    ["package", { name: "commons" }, "commons"],
  ])("%s の値 %o を %s と示す", (column, row, text) => {
    expect(listCell(column, row, settings)).toBe(text);
  });
});
