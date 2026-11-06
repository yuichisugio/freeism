import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { ProblemDetails } from "../../shared/contracts/problem-details";
import { ApiError } from "../api/api-client";
import { ProblemMessage } from "./problem-message";

/**
 * Problem Detailsの失敗の応答から作るApiError。
 */
function apiErrorOf(
  problem: Partial<ProblemDetails> & Pick<ProblemDetails, "code" | "status">,
  headers: Record<string, string> = {},
) {
  return new ApiError(
    problem.status,
    {
      type: "https://points.freeism.app/problems/x",
      title: "x",
      requestId: "req_body",
      ...problem,
    },
    new Headers(headers),
  );
}

/**
 * 表示言語を決めて、失敗の表示を描く。
 */
function renderProblem(
  error: unknown,
  {
    language = "ja",
    fieldLabels,
  }: { language?: "ja" | "en"; fieldLabels?: Record<string, string> } = {},
) {
  document.documentElement.lang = language;
  return render(<ProblemMessage error={error} fieldLabels={fieldLabels} />);
}

/**
 * APIの失敗の表示を、表示言語ごとの文言で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ./problem-message.tsx
 */
describe("APIの失敗の表示", () => {
  it.each([
    ["ja", "残高が足りません。"],
    ["en", "The balance is insufficient."],
  ] as const)("エラーコードを%sの説明で示す", (language, text) => {
    renderProblem(apiErrorOf({ code: "INSUFFICIENT_BALANCE", status: 409 }), { language });

    expect(screen.getByRole("alert").textContent).toContain(text);
  });

  it("入力エラーを、CSVの行と項目の見出しとともに、コードの辞書の説明で示す", () => {
    renderProblem(
      apiErrorOf({
        code: "VALIDATION_FAILED",
        status: 422,
        errors: [
          { row: 2, field: "amount", code: "INVALID_AMOUNT", message: "Enter a valid amount." },
          { row: 3, code: "CSV_COLUMN_COUNT_MISMATCH", message: "Match the columns." },
          { row: 4, code: "INSUFFICIENT_BALANCE", message: "Insufficient." },
          { field: "basicInfo.name", code: "REQUIRED", message: "Enter a value." },
        ],
      }),
      { fieldLabels: { amount: "金額" } },
    );

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "2行目の金額: 金額は半角の数字で、整数部30桁・小数部4桁までにしてください（例：12.5）。",
      "3行目: 見出しと列の数が違います。区切りのカンマを確かめてください。",
      "4行目: 残高が足りません。",
      "basicInfo.name: 入力してください。",
    ]);
  });

  it.each([
    ["ja", "評価軸の最小単位の倍数にしてください。"],
    ["en", "Enter a multiple of the evaluation criterion's minimum unit."],
  ] as const)("入力エラーのコードを%sの辞書で示す", (language, text) => {
    renderProblem(
      apiErrorOf({
        code: "VALIDATION_FAILED",
        status: 422,
        errors: [
          {
            field: "amount",
            code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT",
            message: "Use the unit.",
          },
        ],
      }),
      { language },
    );

    expect(screen.getByRole("listitem").textContent).toBe(`amount: ${text}`);
  });

  it("一覧の何件目かまで指す項目は、見出しがなければ一覧の項目の見出しで示す", () => {
    renderProblem(
      apiErrorOf({
        code: "VALIDATION_FAILED",
        status: 422,
        errors: [
          {
            field: "entries.0.recipient.profileUrls.2",
            code: "SOMETHING_NEW",
            message: "Fix the URL.",
          },
        ],
      }),
      { fieldLabels: { "entries.0.recipient.profileUrls": "1件目のプロフィールのURL" } },
    );

    expect(screen.getByRole("listitem").textContent).toBe("1件目のプロフィールのURL: Fix the URL.");
  });

  it("辞書にない入力エラーのコードは、APIの英語の説明を示す", () => {
    renderProblem(
      apiErrorOf({
        code: "VALIDATION_FAILED",
        status: 422,
        errors: [{ field: "x", code: "SOMETHING_NEW", message: "Fix the value of x." }],
      }),
    );

    expect(screen.getByRole("listitem").textContent).toBe("x: Fix the value of x.");
  });

  it("429では、Retry-Afterの秒数だけ待ってからやり直すよう案内する", () => {
    renderProblem(apiErrorOf({ code: "RATE_LIMITED", status: 429 }, { "Retry-After": "60" }));

    expect(screen.getByRole("alert").textContent).toContain("60秒後にやり直してください。");
  });

  it("本文にコードのない429も、回数の制限と待ち時間を示す", () => {
    renderProblem(new ApiError(429, null, new Headers({ "Retry-After": "60" })));

    expect(screen.getByRole("alert").textContent).toContain("操作の回数が多すぎます。");
    expect(screen.getByRole("alert").textContent).toContain("60秒後にやり直してください。");
  });

  it("問い合わせに使う通信IDを、X-Request-Idから示す", () => {
    renderProblem(
      apiErrorOf({ code: "INTERNAL_ERROR", status: 500 }, { "X-Request-Id": "req_header" }),
      { language: "en" },
    );

    expect(screen.getByText("Request ID: req_header")).toBeTruthy();
  });

  it.each([
    [
      "エラーコードのない応答は、状態コードを示す",
      new ApiError(502, null, new Headers()),
      "状態コード502",
    ],
    [
      "応答のない失敗は、通信の失敗を示す",
      new TypeError("Failed to fetch"),
      "通信できませんでした。",
    ],
  ])("%s", (_label, error, text) => {
    renderProblem(error);

    expect(screen.getByRole("alert").textContent).toContain(text);
  });
});
