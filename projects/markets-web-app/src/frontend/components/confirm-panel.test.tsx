import { screen } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { useState } from "react";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { useConfirmation } from "../query/use-confirmation.ts";
import { dataResponse, mockApi, problemResponse } from "../test/support/mock-api.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderComponent } from "../test/support/render-app.tsx";
import { ConfirmPanel } from "./confirm-panel.tsx";
import { FailureNotice } from "./failure-notice.tsx";
import { FormTextField, SubmitButton, useValidatedForm } from "./form.tsx";
import { Notice } from "./notice.tsx";

describe("入力から確認、確定までの流れ", () => {
  it("入力の誤りを入力欄に示し、正しければ確認へ進み、確定すると完了を案内する", async () => {
    mockAuth();
    const previews = mockApi("QUERY", "/gift/preview", ({ body }) =>
      dataResponse({ total: `${(body as { price: string }).price}0`, hash: "hash-1" }),
    );
    const confirms = mockApi("POST", "/gift", () => dataResponse({ giftId: "gift-1" }));
    const { user } = await renderComponent(<GiftScreen />);

    await user.click(screen.getByRole("button", { name: "確認へ進む" }));
    const price = screen.getByRole("textbox", { name: "価格" });
    expect(await screen.findByText("入力してください。")).toBeTruthy();
    expect(document.activeElement).toBe(price);
    expect(previews).toHaveLength(0);

    await user.type(price, "5");
    await user.click(screen.getByRole("button", { name: "確認へ進む" }));
    const heading = await screen.findByRole("heading", { name: "内容の確認" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("合計：50")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "確定する" }));
    const completed = await screen.findByRole("status");
    expect(completed.textContent).toContain("gift-1を送りました。");
    expect(document.activeElement).toBe(completed);
    expect(confirms[0]!.body).toEqual({ price: "5", validationHash: "hash-1" });
  });

  it("入力に戻ると、入力した値と、押したボタンへのフォーカスを保つ", async () => {
    mockAuth();
    mockApi("QUERY", "/gift/preview", () => dataResponse({ total: "50", hash: "hash-1" }));
    const { user } = await renderComponent(<GiftScreen />);

    await user.type(screen.getByRole("textbox", { name: "価格" }), "5");
    await user.click(screen.getByRole("button", { name: "確認へ進む" }));
    await user.click(await screen.findByRole("button", { name: "入力に戻る" }));

    expect(screen.queryByRole("heading", { name: "内容の確認" })).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "価格" }).value).toBe("5");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "確認へ進む" }));
  });

  it("確認の後に内容が変わったら、最新の内容で確認し直す", async () => {
    mockAuth();
    let latest = { total: "50", hash: "hash-1" };
    mockApi("QUERY", "/gift/preview", () => dataResponse(latest));
    const confirms = mockApi("POST", "/gift", ({ body }) =>
      (body as { validationHash: string }).validationHash === latest.hash
        ? dataResponse({ giftId: "gift-1" })
        : problemResponse(409, "CONFIRMATION_CHANGED"),
    );
    const { user } = await renderComponent(<GiftScreen />);

    await user.type(screen.getByRole("textbox", { name: "価格" }), "5");
    await user.click(screen.getByRole("button", { name: "確認へ進む" }));
    await screen.findByText("合計：50");
    latest = { total: "60", hash: "hash-2" };
    await user.click(screen.getByRole("button", { name: "確定する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "確認した後に内容が変わったため",
    );
    expect(screen.getByText("合計：60")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "確定する" }));
    await screen.findByRole("status");
    expect(confirms).toHaveLength(2);
  });

  it("確定に失敗したら、確認の中で理由を示して、やり直せる", async () => {
    mockAuth();
    mockApi("QUERY", "/gift/preview", () => dataResponse({ total: "50", hash: "hash-1" }));
    mockApi("POST", "/gift", () =>
      problemResponse(429, "RATE_LIMITED", { headers: { "Retry-After": "30" } }),
    );
    const { user } = await renderComponent(<GiftScreen />);

    await user.type(screen.getByRole("textbox", { name: "価格" }), "5");
    await user.click(screen.getByRole("button", { name: "確認へ進む" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("30秒後にやり直してください。");
    expect(alert.textContent).toContain("req_test");
    expect(alert.textContent).not.toContain("受け付けられている場合があります");
    expect(screen.getByRole("button", { name: "確定する" })).toBeTruthy();
  });

  it("確定の結果を受け取れなかったら、同じ内容のまま確定し直すように案内する", async () => {
    mockAuth();
    mockApi("QUERY", "/gift/preview", () => dataResponse({ total: "50", hash: "hash-1" }));
    mockApi("POST", "/gift", () => HttpResponse.error());
    const { user } = await renderComponent(<GiftScreen />);

    await user.type(screen.getByRole("textbox", { name: "価格" }), "5");
    await user.click(screen.getByRole("button", { name: "確認へ進む" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "受け付けられている場合があります。",
    );
  });
});

const giftSchema = v.object({ price: v.pipe(v.string(), v.nonEmpty()) });

/** 画面の担当が書く、入力・確認・完了の画面の例。 */
function GiftScreen() {
  const [giftId, setGiftId] = useState<string>();
  const form = useValidatedForm({ schema: giftSchema, defaultValues: { price: "" } });
  const confirmation = useConfirmation<
    v.InferOutput<typeof giftSchema>,
    { total: string; hash: string },
    { giftId: string }
  >({
    preview: (body) => ({ path: "/gift/preview", body }),
    confirm: (input, preview) => ({
      method: "POST",
      path: "/gift",
      body: { ...input, validationHash: preview.hash },
      isIdempotent: true,
    }),
    onConfirmed: (result) => setGiftId(result.giftId),
  });

  if (giftId) {
    return (
      <Notice isFocused status="success">
        {giftId}を送りました。
      </Notice>
    );
  }
  return (
    <>
      <form hidden={confirmation.review !== null} onSubmit={form.handleSubmit(confirmation.open)}>
        <FormTextField control={form.control} label="価格" name="price" />
        {confirmation.error && <FailureNotice error={confirmation.error} />}
        <SubmitButton isPending={confirmation.isPreviewing}>確認へ進む</SubmitButton>
      </form>
      {confirmation.review && (
        <ConfirmPanel confirmation={confirmation}>
          合計：{confirmation.review.preview.total}
        </ConfirmPanel>
      )}
    </>
  );
}
