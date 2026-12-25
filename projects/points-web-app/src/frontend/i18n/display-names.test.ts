import { describe, expect, it } from "vite-plus/test";

import { displayTargetName, displayUserName } from "./display-names";
import { MESSAGES } from "./messages";

/**
 * APIが日本語で返す名前の、表示言語での示し方を確かめる。
 * @see ./display-names.ts
 */
describe("APIが返す名前の表示", () => {
  it("英語では、匿名表示の要素の名前だけを英語で組み直す", () => {
    const { en } = MESSAGES;

    expect(displayTargetName({ name: "匿名Aの評価軸", anonymized: true }, en)).toBe(
      "Anonymous criterion A",
    );
    expect(displayTargetName({ name: "匿名ABのパッケージ", anonymized: true }, en)).toBe(
      "Anonymous package AB",
    );
    expect(displayTargetName({ name: "匿名Aの評価軸", anonymized: false }, en)).toBe(
      "匿名Aの評価軸",
    );
  });

  it("日本語では、匿名名をそのまま示す", () => {
    expect(displayTargetName({ name: "匿名Bのパッケージ", anonymized: true }, MESSAGES.ja)).toBe(
      "匿名Bのパッケージ",
    );
  });

  it("初回登録の表示名と完全に一致する名前だけを訳す", () => {
    expect(displayUserName("仮ユーザー", MESSAGES.en)).toBe("Provisional user");
    expect(displayUserName("仮ユーザー2", MESSAGES.en)).toBe("仮ユーザー2");
    expect(displayUserName("仮ユーザー", MESSAGES.ja)).toBe("仮ユーザー");
  });
});
