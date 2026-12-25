import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { profileFieldSchemas } from "./profile.ts";

const { name, externalAccounts } = profileFieldSchemas;

describe("表示名", () => {
  it.each([
    ["NFCに正規化する", "\u304b\u3099", "\u304c"],
    ["前後の空白を除く", " 名前 ", "名前"],
    ["100文字を受け付ける", "あ".repeat(100), "あ".repeat(100)],
    ["サロゲートペアも1文字と数える", "𠮷".repeat(100), "𠮷".repeat(100)],
  ])("%s", (_, input, expected) => {
    expect(v.parse(name, input)).toBe(expected);
  });

  it.each([
    ["空", ""],
    ["空白だけ", " \u3000"],
    ["101文字", "あ".repeat(101)],
    ["改行を含む", "名\n前"],
  ])("%sの入力を拒否する", (_, input) => {
    expect(v.is(name, input)).toBe(false);
  });
});

describe("外部サービスのアカウント名", () => {
  const accountOf = (service: string) => ({ service, accountName: "example" });
  const accounts = (count: number) =>
    Array.from({ length: count }, (_, index) => accountOf(`サービス${index}`));

  it("10件まで受け付け、11件を拒否する", () => {
    expect(v.is(externalAccounts, accounts(10))).toBe(true);
    expect(v.is(externalAccounts, accounts(11))).toBe(false);
  });

  it("サービス名の大文字と小文字を保ち、違いだけの重複を拒否する", () => {
    expect(v.parse(externalAccounts, [accountOf("GitHub")])).toEqual([accountOf("GitHub")]);
    const { issues } = v.safeParse(externalAccounts, [accountOf("GitHub"), accountOf(" github")]);
    expect(issues).toMatchObject([{ message: "DUPLICATED" }]);
  });
});
