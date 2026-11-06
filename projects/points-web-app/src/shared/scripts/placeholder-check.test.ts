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

  it("本番のビルドで仮のメールが残っていれば、ファイル名を挙げて失敗にする", () => {
    expect(() => checkPlaceholders("production", files)).toThrow(/privacy\.html/);
  });

  it("本番のビルドで仮の施行日が残っていれば、ファイル名を挙げて失敗にする", () => {
    expect(() =>
      checkPlaceholders("production", {
        "terms.html": "<p>本規約は、YYYY-MM-DDから施行する。</p>",
      }),
    ).toThrow(/YYYY-MM-DD.*terms\.html/);
  });

  it("本番以外のビルドでは失敗にせず、残っているファイルの警告を返す", () => {
    expect(checkPlaceholders("local", files)).toMatch(/privacy\.html/);
    expect(checkPlaceholders("staging", files)).toMatch(/privacy\.html/);
  });

  it("仮の値が残っていなければ、何も返さない", () => {
    expect(
      checkPlaceholders("production", {
        "privacy.html": "privacy@freeism.app",
        "terms.html": "本規約は、2026-12-01から施行する。",
      }),
    ).toBe(undefined);
  });
});
