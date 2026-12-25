import { describe, expect, it } from "vite-plus/test";

import { deployFailures } from "./deploy-gate.ts";

const ready = { publishable: true, documents: { "privacy.ja.md": "privacy@freeism.app 2027-02-01" } };
const placeholders = {
  "privacy.ja.md": "privacy@example.invalid YYYY-MM-DD",
  "privacy.en.md": "privacy@freeism.app YYYY-MM-DD",
};

describe("deployFailures", () => {
  it.each([undefined, "staging", "production"])("すべて決まっていれば、%s のビルドを通す", (target) => {
    expect(deployFailures(target, ready)).toEqual([]);
  });

  it("手元のビルドは、配信できないデータと仮の値のままでも通す", () => {
    expect(deployFailures(undefined, { publishable: false, documents: placeholders })).toEqual([]);
  });

  it("stagingは、配信できないデータと仮のメールアドレスを止め、仮の施行日は通す", () => {
    expect(deployFailures("staging", { publishable: false, documents: placeholders })).toEqual([
      "公開前の確認に合格していないデータです（summary.jsonのpublishableがtrueでない）",
      "仮の値 privacy@example.invalid が残っています：privacy.ja.md",
    ]);
    const undated = { "privacy.ja.md": "privacy@freeism.app YYYY-MM-DD" };
    expect(deployFailures("staging", { publishable: true, documents: undated })).toEqual([]);
  });

  it("本番は、配信できないデータと、残っている仮の値をすべて示す", () => {
    expect(deployFailures("production", { publishable: false, documents: placeholders })).toEqual([
      "公開前の確認に合格していないデータです（summary.jsonのpublishableがtrueでない）",
      "仮の値 privacy@example.invalid が残っています：privacy.ja.md",
      "仮の値 YYYY-MM-DD が残っています：privacy.ja.md",
      "仮の値 YYYY-MM-DD が残っています：privacy.en.md",
    ]);
  });
});
