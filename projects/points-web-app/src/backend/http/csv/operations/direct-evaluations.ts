import * as v from "valibot";

import {
  DIRECT_EVALUATION_MEMO_MAX_LENGTH,
  isEvaluationAt,
} from "../../../domain/direct-evaluations/direct-evaluation";
import { parseRecipientInput } from "../../../domain/recipients/parse-recipient-input";
import { RECIPIENT_PROFILE_URL_LIMIT } from "../../../domain/recipients/recipient-input";
import type { DirectEvaluationCsvInput } from "../../../usecases/csv-imports/direct-evaluations-csv";
import { amountSchema } from "../../request-schemas";
import { optionalCell, requiredCell, urlListCell } from "../csv-cells";
import type { CsvItemFieldMapping } from "../csv-errors";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * 直接評価のCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = [
  "recipientProfileUrl",
  "recipientAccountsOrigin",
  "recipientAccountsUserId",
  "recipientProvider",
  "recipientProviderAccountId",
  "recipientProviderUsername",
  "evaluationCriterionId",
  "amount",
  "evaluationAt",
  "memo",
] as const;

/**
 * 宛先の項目と、その列名。
 */
const RECIPIENT_COLUMNS = {
  profileUrls: "recipientProfileUrl",
  accountsOrigin: "recipientAccountsOrigin",
  accountsUserId: "recipientAccountsUserId",
  provider: "recipientProvider",
  providerAccountId: "recipientProviderAccountId",
  providerUsername: "recipientProviderUsername",
} as const;

/**
 * 列ごとのセルの検証。
 * URL候補はカンマ区切りで最大5件とし、各URLの形式は宛先の検証でフォームと同じコードにする。
 * 額は符号付きで0も受け付け、メモはNFCへ正規化してから200文字以下を検査する。
 */
const cellsSchema = v.object({
  recipientProfileUrl: optionalCell(urlListCell(RECIPIENT_PROFILE_URL_LIMIT, v.string())),
  recipientAccountsOrigin: optionalCell(v.string()),
  recipientAccountsUserId: optionalCell(v.string()),
  recipientProvider: optionalCell(v.string()),
  recipientProviderAccountId: optionalCell(v.string()),
  recipientProviderUsername: optionalCell(v.string()),
  evaluationCriterionId: requiredCell(v.string()),
  amount: requiredCell(amountSchema),
  evaluationAt: requiredCell(v.pipe(v.string(), v.check(isEvaluationAt))),
  memo: optionalCell(
    v.pipe(v.string(), v.normalize("NFC"), v.maxCodePoints(DIRECT_EVALUATION_MEMO_MAX_LENGTH)),
  ),
});

type Cells = v.InferOutput<typeof cellsSchema>;

/**
 * 直接評価のCSVの読み取り方。
 * 宛先の種類は値を入れた列から決め、使わない種類の列に値があれば`RECIPIENT_IDENTIFIER_AMBIGUOUS`とする。
 * 宛先の誤りは、フォームと同じコードを宛先の列名（宛先全体の誤りは列なし）で返す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 * @see ../../routes/csv-import-direct-evaluations.worker.test.ts
 */
export const directEvaluationCsv: CsvRowSpec<(typeof COLUMNS)[number], DirectEvaluationCsvInput> = {
  maxRows: 1_000,
  columns: COLUMNS,
  rowSchema: v.pipe(
    cellsSchema,
    v.rawTransform(({ dataset, addIssue, NEVER }) => {
      const { evaluationCriterionId, amount, evaluationAt, memo } = dataset.value;
      const fields = recipientFieldsOf(dataset.value);
      const parsed = parseRecipientInput(fields);
      if (parsed.ok) {
        return {
          evaluationCriterionId,
          recipient: parsed.recipient,
          amount,
          evaluationAt,
          ...(memo === undefined ? {} : { memo }),
        };
      }
      for (const { path, code } of parsed.issues) {
        const column = recipientColumnOf(String(path[0] ?? ""));
        addIssue({
          message: code,
          ...(column === undefined
            ? {}
            : {
                path: [
                  {
                    type: "object",
                    origin: "value",
                    input: dataset.value,
                    key: column,
                    value: dataset.value[column],
                  },
                ],
              }),
        });
      }
      return NEVER;
    }),
  ),
};

/**
 * 直接評価のユースケースの件の項目のパスを、CSVの列名へ対応付ける方法。
 * 宛先の中の項目（`recipient.profileUrls.0`など）は宛先の列名にし、宛先全体の誤りは列を持たない。
 * @see ../csv-errors.ts
 */
export const directEvaluationCsvFields: CsvItemFieldMapping = {
  itemsPath: "entries",
  columnOf: (itemField) => {
    const [first = "", second = ""] = itemField.split(".");
    if (first === "recipient") return recipientColumnOf(second);
    return (COLUMNS as readonly string[]).includes(first) ? first : undefined;
  },
};

// --------------------------------------------------

/**
 * 値を入れた宛先の列から宛先の種類を決め、宛先の入力にする。
 * 種類が決まらなければ種類を省き、宛先の検証で`RECIPIENT_IDENTIFIER_REQUIRED`にする。
 */
function recipientFieldsOf(cells: Cells): Record<string, unknown> {
  const fields = {
    profileUrls: cells.recipientProfileUrl,
    accountsOrigin: cells.recipientAccountsOrigin,
    accountsUserId: cells.recipientAccountsUserId,
    provider: cells.recipientProvider,
    providerAccountId: cells.recipientProviderAccountId,
    providerUsername: cells.recipientProviderUsername,
  };
  const type =
    fields.profileUrls !== undefined
      ? "URL"
      : fields.accountsOrigin !== undefined || fields.accountsUserId !== undefined
        ? "ACCOUNTS_USER"
        : fields.providerAccountId !== undefined
          ? "PROVIDER_ACCOUNT"
          : fields.providerUsername !== undefined
            ? "PROVIDER_USERNAME"
            : undefined;
  return Object.fromEntries(
    Object.entries({ type, ...fields }).filter(([, value]) => value !== undefined),
  );
}

/**
 * 宛先の項目名を、その列名にする。
 */
function recipientColumnOf(field: string): (typeof COLUMNS)[number] | undefined {
  return RECIPIENT_COLUMNS[field as keyof typeof RECIPIENT_COLUMNS];
}
