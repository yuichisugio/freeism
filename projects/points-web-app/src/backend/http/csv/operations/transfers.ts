import * as v from "valibot";

import type { TransferRequest } from "../../../usecases/transfers/plan-transfer";
import { positiveAmountSchema } from "../../request-schemas";
import { requiredCell } from "../csv-cells";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * 譲渡のCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = ["evaluationCriterionId", "amount", "recipientUserId"] as const;

/**
 * 譲渡のCSVの読み取り方。
 * すべての列を必須とし、額はフォームの譲渡と同じ正の金額とする。
 * 送信者は認証した本人とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../routes/csv-import-transfers.worker.test.ts
 */
export const transferCsv: CsvRowSpec<(typeof COLUMNS)[number], TransferRequest> = {
  maxRows: 1_000,
  columns: COLUMNS,
  rowSchema: v.object({
    evaluationCriterionId: requiredCell(v.string()),
    amount: requiredCell(positiveAmountSchema),
    recipientUserId: requiredCell(v.string()),
  }),
};
