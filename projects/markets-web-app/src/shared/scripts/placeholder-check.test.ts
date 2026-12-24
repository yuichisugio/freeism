import { expect, it } from "vite-plus/test";

import { findPlaceholders } from "./placeholder-check.ts";

it("仮の窓口メールと、規約とポリシーの仮の施行日を見つける", () => {
  expect(
    findPlaceholders([
      { path: "terms.html", content: "<p>本規約は、YYYY-MM-DDから施行します。</p>" },
      {
        path: "privacy.html",
        content: "<p>privacy@example.invalid</p><p>YYYY-MM-DDから施行します。</p>",
      },
      {
        path: "assets/privacy-abc.js",
        content: "`Email privacy@example.invalid. It takes effect on YYYY-MM-DD.`",
      },
      { path: "assets/terms-abc.js", content: "`The Terms take effect on YYYY-MM-DD.`" },
    ]),
  ).toEqual([
    "terms.html: YYYY-MM-DD",
    "privacy.html: privacy@example.invalid",
    "privacy.html: YYYY-MM-DD",
    "assets/privacy-abc.js: privacy@example.invalid",
    "assets/privacy-abc.js: YYYY-MM-DD",
    "assets/terms-abc.js: YYYY-MM-DD",
  ]);
});

it("確定した値と、ほかのページの書式の説明は見つけない", () => {
  expect(
    findPlaceholders([
      { path: "terms.html", content: "<p>本規約は、2027-01-15から施行します。</p>" },
      { path: "docs.html", content: "<p>日付はYYYY-MM-DDの形で書きます。</p>" },
      { path: "assets/docs-abc.js", content: "`日付はYYYY-MM-DDの形で書きます。`" },
    ]),
  ).toEqual([]);
});
