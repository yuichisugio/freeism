import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { adminSchema, personSchema } from "./person";
import { detailPageBodySchema } from "./success-body";

/**
 * 評価軸・パッケージの利用状態。
 */
export const TARGET_STATUSES = ["ACTIVE", "INACTIVE"] as const;

/**
 * 子パッケージまで展開して同じ軸を合算した構成の1件。
 * 閲覧者が閲覧できない非公開の評価軸は、名前を匿名名とし、出品の計算に使うIDとほかの項目は持つ。
 * 評価軸の詳細の`calculation`も、同じ形とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 */
export const calculationItemSchema = v.object({
  evaluationCriterionId: v.string(),
  weight: v.pipe(v.number(), v.integer()),
  minimumUnit: decimalSchema,
  status: v.picklist(TARGET_STATUSES),
  buyNowEnabled: v.boolean(),
  isPublic: v.boolean(),
  anonymized: v.boolean(),
  name: v.string(),
});

/**
 * 構成の1件の型。
 */
export type CalculationItem = v.InferOutput<typeof calculationItemSchema>;

/**
 * 直接の構成要素の1件。
 * 匿名表示の要素は、種類・匿名名・割合を持ち、IDは管理用の範囲でだけ持つ。
 */
const pointPackageComponentSchema = v.object({
  type: v.picklist(["AXIS", "PACKAGE"]),
  weight: v.pipe(v.number(), v.integer()),
  displayOrder: v.pipe(v.number(), v.integer()),
  anonymized: v.boolean(),
  name: v.string(),
  evaluationCriterionId: v.optional(v.string()),
  pointPackageId: v.optional(v.string()),
  status: v.optional(v.picklist(TARGET_STATUSES)),
});

/**
 * パッケージの詳細。
 * 公開の取得では、非公開の管理者・更新者を隠し、非公開の構成要素を匿名名で示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 */
const pointPackageSchema = v.object({
  type: v.literal("POINT_PACKAGE"),
  id: v.string(),
  name: v.string(),
  description: v.nullable(v.string()),
  relatedUrl: v.array(v.string()),
  isPublic: v.boolean(),
  status: v.picklist(TARGET_STATUSES),
  editable: v.boolean(),
  createdAt: v.string(),
  updatedAt: v.string(),
  version: v.pipe(v.number(), v.integer()),
  admins: v.array(adminSchema),
  updatedBy: personSchema,
  totalWeight: v.pipe(v.number(), v.integer()),
  components: v.array(pointPackageComponentSchema),
  calculation: v.array(calculationItemSchema),
});

/**
 * パッケージの詳細の型。
 */
export type PointPackageDetail = v.InferOutput<typeof pointPackageSchema>;

/**
 * パッケージの詳細の成功の本文。
 * `meta`には、直接の構成要素のページ情報を入れる。
 */
export const pointPackageBodySchema = v.pipe(
  detailPageBodySchema(pointPackageSchema),
  v.metadata({ ref: "PointPackageBody" }),
);

/**
 * パッケージの詳細の成功の本文の型。
 */
export type PointPackageBody = v.InferOutput<typeof pointPackageBodySchema>;
