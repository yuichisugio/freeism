import { describe, expect, it } from "vite-plus/test";

import { UsecaseError } from "../../usecases/usecase-error";
import { csvRowErrorOf } from "./csv-errors";

const ROWS = [{ row: 2 }, { row: 3 }, { row: 5 }];

/**
 * 件の項目のパスを、CSVの列名にする。
 */
function columnOf(itemField: string): string | undefined {
  if (itemField.startsWith("recipient.profileUrls")) return "recipientProfileUrl";
  return itemField === "amount" ? "amount" : undefined;
}

/**
 * ユースケースの件ごとの失敗を、CSVの行と列の失敗にすることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 */
describe("csvRowErrorOf", () => {
  it("件の位置と項目のパスを、行番号と列名にする", () => {
    const error = new UsecaseError("VALIDATION_FAILED", {
      errors: [
        { field: "entries.2.recipient.profileUrls.0", code: "URL_INVALID", message: "Fix." },
        { field: "entries.0.amount", code: "AMOUNT_OUT_OF_RANGE", message: "Reduce." },
        { field: "entries.1.unknown", code: "X", message: "Fix." },
      ],
    });

    const mapped = csvRowErrorOf(error, ROWS, columnOf);

    expect(mapped.code).toBe("VALIDATION_FAILED");
    expect(mapped.details.errors).toEqual([
      { row: 5, field: "recipientProfileUrl", code: "URL_INVALID", message: "Fix." },
      { row: 2, field: "amount", code: "AMOUNT_OUT_OF_RANGE", message: "Reduce." },
      { row: 3, code: "X", message: "Fix." },
    ]);
  });

  it("件に対応しない項目の失敗と、ほかの補足情報はそのまま保つ", () => {
    const error = new UsecaseError("DEPENDENCY_UNAVAILABLE", {
      status: 503,
      errors: [{ field: "evaluationCriterionId", code: "X", message: "Fix." }],
    });

    const mapped = csvRowErrorOf(error, ROWS, columnOf);

    expect(mapped.details).toEqual({
      status: 503,
      errors: [{ field: "evaluationCriterionId", code: "X", message: "Fix." }],
    });
  });
});
