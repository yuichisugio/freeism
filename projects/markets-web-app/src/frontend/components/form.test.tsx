import { screen } from "@testing-library/react";
import { useState } from "react";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { amountSchema } from "../../shared/schemas/amount.ts";
import { setLanguage } from "../i18n/language.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderComponent } from "../test/support/render-app.tsx";
import {
  FormCheckbox,
  FormSelect,
  FormTextField,
  SubmitButton,
  useValidatedForm,
} from "./form.tsx";

describe("フォームの入力欄", () => {
  it.each([
    ["", "", "入力してください。"],
    ["価格", "1.23456", "0以上の数を、小数4桁までで入力してください。"],
    ["題名", "長すぎる題名", "長さか件数が、決められた範囲にありません。"],
    ["理由", "NG", "使えない列があります。"],
  ])("%s「%s」の誤りを「%s」と示す", async (label, value, message) => {
    mockAuth();
    const { user } = await renderComponent(<Form />);
    if (label) await user.type(screen.getByRole("textbox", { name: label }), value);
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
  });

  it("言語を切り替えると、入力を保ったまま、表示中の誤りも翻訳する", async () => {
    mockAuth();
    const { user } = await renderComponent(<Form />);
    const price = screen.getByRole<HTMLInputElement>("textbox", { name: "価格" });
    await user.type(price, "abc");
    await user.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("0以上の数を、小数4桁までで入力してください。");

    setLanguage("en");
    expect(
      await screen.findByText("Enter a number of 0 or more with up to 4 decimal places."),
    ).toBeTruthy();
    expect(price.value).toBe("abc");
  });

  it("選択肢とチェックの値を、入力と一緒に渡す", async () => {
    mockAuth();
    const { user } = await renderComponent(<Form />);
    await user.type(screen.getByRole("textbox", { name: "価格" }), "10");
    await user.type(screen.getByRole("textbox", { name: "題名" }), "本");
    await user.type(screen.getByRole("textbox", { name: "理由" }), "寄付");
    await user.click(screen.getByRole("button", { name: /種類/ }));
    await user.click(await screen.findByRole("option", { name: "サービス" }));
    await user.click(screen.getByRole("checkbox", { name: "即決を使う" }));
    await user.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText(
        JSON.stringify({
          price: "10",
          title: "本",
          reason: "寄付",
          kind: "SERVICE",
          hasBuyNow: true,
        }),
      ),
    ).toBeTruthy();
  });
});

const schema = v.object({
  price: amountSchema,
  title: v.pipe(v.string(), v.minCodePoints(1), v.maxCodePoints(5)),
  reason: v.pipe(
    v.string(),
    v.check((value) => value !== "NG", "CSV_HEADER_UNKNOWN"),
  ),
  kind: v.picklist(["GOODS", "SERVICE"]),
  hasBuyNow: v.boolean(),
});

function Form() {
  const [saved, setSaved] = useState("");
  const form = useValidatedForm({
    schema,
    defaultValues: { price: "", title: "", reason: "", kind: "GOODS", hasBuyNow: false },
  });
  return (
    <form onSubmit={form.handleSubmit((values) => setSaved(JSON.stringify(values)))}>
      <FormTextField control={form.control} label="価格" name="price" />
      <FormTextField control={form.control} label="題名" name="title" />
      <FormTextField control={form.control} isMultiline label="理由" name="reason" />
      <FormSelect
        control={form.control}
        label="種類"
        name="kind"
        options={[
          { value: "GOODS", label: "商品" },
          { value: "SERVICE", label: "サービス" },
        ]}
      />
      <FormCheckbox control={form.control} label="即決を使う" name="hasBuyNow" />
      <SubmitButton isPending={form.formState.isSubmitting}>保存</SubmitButton>
      <output>{saved}</output>
    </form>
  );
}
