import * as v from "valibot";

import { POINT_PACKAGE_COMPONENT_LIMIT } from "../../domain/point-packages/point-package";
import {
  amountSchema,
  evaluationMonthSchema,
  httpsUrlSchema,
  RELATED_URL_LIMIT,
} from "../request-schemas";

/**
 * セルの値の検証。
 * 空欄でないセルの文字列を受け取り、列の値へ変える。
 */
type CellSchema = v.GenericSchema<string, unknown>;

/**
 * 空欄のセルを値なし（`undefined`）にする。
 * 空白だけのセルは空欄と区別し、そのまま値として検証する。
 */
const blankAsUndefined = v.transform((cell: string) => (cell === "" ? undefined : cell));

/**
 * 必須のセル。
 * 空欄は、JSON本文の項目がない場合と同じ`REQUIRED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 */
export function requiredCell<S extends CellSchema>(schema: S) {
  return v.pipe(v.string(), blankAsUndefined, schema);
}

/**
 * 任意のセル。
 * 空欄は値なし（`undefined`）とし、値があれば`schema`で検証する。
 */
export function optionalCell<S extends CellSchema>(schema: S) {
  return v.pipe(v.string(), blankAsUndefined, v.optional(schema));
}

/**
 * 真偽値のセル。
 * `true | false`だけを受け付ける。
 */
export const booleanCell = v.pipe(
  v.picklist(["true", "false"]),
  v.transform((cell) => cell === "true"),
);

/**
 * 定義した表記のどれかを入れるセル。
 * 状態や操作の種類などを、表示言語によらない表記で受け付ける。
 */
export function enumCell<const T extends readonly [string, ...string[]]>(values: T) {
  return v.picklist(values);
}

/**
 * 金額のセル。
 * 書式と桁数はフォームの金額と同じとし、符号・0の可否は操作ごとの検証で足す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const amountCell = amountSchema;

/**
 * 更新・削除で照らす、現在の`version`のセル。
 * 1以上の安全整数を表す十進数とする。
 */
export const versionCell = v.pipe(
  v.string(),
  v.regex(/^[1-9]\d*$/),
  v.transform(Number),
  v.safeInteger(),
);

/**
 * 評価対象月のセル。
 * UTCの年月を表す`YYYY-MM`とする。
 */
export const evaluationMonthCell = evaluationMonthSchema;

/**
 * カンマ区切りのURLの一覧のセル。
 * 各URLの前後の空白は除き、区切りのカンマをURL内の文字として扱わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 */
export function urlListCell(max: number, itemSchema: CellSchema = httpsUrlSchema) {
  return v.pipe(v.string(), v.transform(splitList), urlArraySchema(max, itemSchema));
}

/**
 * 評価軸・パッケージの関連URLのセル。
 * 空欄は値なし（更新では現在値の維持）、`[]`は空の一覧（全削除）、URLの指定は一覧全体の置き換えとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export const relatedUrlUpdateCell = v.pipe(
  v.string(),
  v.transform((cell) => (cell === "" ? undefined : cell === "[]" ? [] : splitList(cell))),
  v.optional(urlArraySchema(RELATED_URL_LIMIT, httpsUrlSchema)),
);

/**
 * パッケージの全構成のセル。
 * `AXIS:軸ID:1,PACKAGE:子パッケージID:3`のように、種類・ID・正の整数の割合をコロンで区切った要素をカンマで並べる。
 * 記載順を表示順とし、1〜1,000件とする。
 * 出力はパッケージの構成要素（`PointPackageComponent`）と同じ形とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export const componentsCell = v.pipe(
  v.string(),
  v.transform((cell) => splitList(cell).map(componentPartsOf)),
  v.array(
    v.object({
      type: v.picklist(["AXIS", "PACKAGE"]),
      id: v.pipe(v.string(), v.nonEmpty()),
      weight: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    }),
  ),
  v.minLength(1),
  v.maxLength(POINT_PACKAGE_COMPONENT_LIMIT),
);

// --------------------------------------------------

/**
 * 条件に当てはまる行で、列の空欄を`REQUIRED`とする行の検証。
 * 新規作成の行の必須の列など、操作の種類によって必須になる列に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export function requiredWhen<TRow extends Record<string, unknown>>(
  column: keyof TRow & string,
  applies: (row: TRow) => boolean,
) {
  return v.forward<TRow, v.CheckIssue<TRow>, [keyof TRow & string]>(
    v.check((row) => !applies(row) || row[column] !== undefined, "REQUIRED"),
    [column] as never,
  );
}

/**
 * 条件に当てはまる行で、値のある列をそれぞれ`INVALID_TYPE`とする行の検証。
 * 削除の行の設定の列など、空欄にする列に使い、コードはJSON本文で受け付けない項目を送った場合と同じにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export function blankWhen<TRow extends Record<string, unknown>>(
  columns: readonly (keyof TRow & string)[],
  applies: (row: TRow) => boolean,
) {
  return v.rawCheck<TRow>(({ dataset, addIssue }) => {
    if (!dataset.typed || !applies(dataset.value)) return;
    for (const column of columns) {
      const value = dataset.value[column];
      if (value === undefined) continue;
      addIssue({
        message: "INVALID_TYPE",
        path: [{ type: "object", origin: "value", input: dataset.value, key: column, value }],
      });
    }
  });
}

// --------------------------------------------------

/**
 * カンマ区切りの値を、前後の空白を除いて分ける。
 */
function splitList(cell: string): string[] {
  return cell.split(",").map((item) => item.trim());
}

/**
 * URLの一覧を、件数の上限まで受け付ける。
 */
function urlArraySchema<S extends CellSchema>(max: number, itemSchema: S) {
  return v.pipe(v.array(itemSchema), v.maxLength(max));
}

/**
 * 構成要素の1件を、種類・ID・割合に分ける。
 * 区切りの数が違う要素は、そのまま返して検証で拒否する。
 * 割合は正の整数の書式のときだけ数にし、それ以外は文字列のまま検証で拒否する。
 */
function componentPartsOf(item: string): unknown {
  const parts = item.split(":");
  if (parts.length !== 3) return item;
  const [type, id, weight = ""] = parts;
  return { type, id, weight: /^[1-9]\d*$/.test(weight) ? Number(weight) : weight };
}
