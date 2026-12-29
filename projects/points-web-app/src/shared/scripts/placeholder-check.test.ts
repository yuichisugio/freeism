import { describe, expect, it } from "vite-plus/test";

import { checkPlaceholders } from "./placeholder-check";

/**
 * 公開前に置き換える仮の窓口メールと仮の施行日が、配信するファイルに残っているかの検査を確かめる。
 * @see ./placeholder-check.ts
 */
describe("checkPlaceholders", () => {
  const files = {
    "privacy.html": '<a href="mailto:privacy@example.invalid">privacy@example.invalid</a>',
    "assets/app.js": "console.log(1)",
  };

  it("仮のメールが残っていれば、ファイル名を挙げた警告を返す", () => {
    expect(checkPlaceholders(files)).toMatch(/privacy@example\.invalid.*privacy\.html/);
  });

  it("仮の施行日が残っていれば、ファイル名を挙げた警告を返す", () => {
    expect(
      checkPlaceholders({ "terms.html": "<p>本規約は、YYYY-MM-DDから施行する。</p>" }),
    ).toMatch(/YYYY-MM-DD.*terms\.html/);
  });

  it("仮の値が残っていなければ、何も返さない", () => {
    expect(
      checkPlaceholders({
        "privacy.html": "privacy@freeism.app",
        "terms.html": "本規約は、2026-12-01から施行する。",
      }),
    ).toBe(undefined);
  });
});
