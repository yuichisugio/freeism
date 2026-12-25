import * as v from "valibot";

import { POINT_PACKAGE_STATUSES } from "../../../domain/point-packages/point-package";
import type { PointPackageCsvChange } from "../../../usecases/csv-imports/point-packages-csv";
import {
  pointPackageDescriptionTextSchema,
  pointPackageNameSchema,
} from "../../../../shared/schemas/managed-target";
import { versionTextSchema } from "../../request-schemas";
import {
  blankWhen,
  booleanCell,
  componentsCell,
  optionalCell,
  relatedUrlUpdateCell,
  requiredCell,
  requiredWhen,
} from "../csv-cells";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * パッケージのCSVで、保存する設定と構成の列名。
 */
const SETTING_COLUMNS = [
  "status",
  "isPublic",
  "name",
  "description",
  "relatedUrl",
  "components",
] as const;

/**
 * パッケージのCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = ["operation", "pointPackageId", "expectedVersion", ...SETTING_COLUMNS] as const;

/**
 * 列ごとのセルの検証。
 * 設定の値の条件は、フォームの作成・更新と同じとする。
 */
const cellsSchema = v.object({
  operation: requiredCell(v.picklist(["SAVE", "DELETE"])),
  pointPackageId: optionalCell(v.string()),
  expectedVersion: optionalCell(versionTextSchema),
  status: optionalCell(v.picklist(POINT_PACKAGE_STATUSES)),
  isPublic: optionalCell(booleanCell),
  name: optionalCell(pointPackageNameSchema),
  description: optionalCell(pointPackageDescriptionTextSchema),
  relatedUrl: relatedUrlUpdateCell,
  components: optionalCell(componentsCell),
});

type Cells = v.InferOutput<typeof cellsSchema>;

const isSave = (cells: Cells) => cells.operation === "SAVE";
const isCreate = (cells: Cells) =>
  isSave(cells) && cells.pointPackageId === undefined && cells.expectedVersion === undefined;

/**
 * パッケージのCSVの読み取り方。
 * 保存の行は名前・状態・公開範囲・全構成を必須とし、空欄の説明・関連URLは空に置き換える。
 * 作成はIDと`expectedVersion`を空欄、更新・削除は両方を必須とする。
 * 削除の行は、設定の列を空欄にする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../routes/csv-import-point-packages.worker.test.ts
 */
export const pointPackageCsv: CsvRowSpec<(typeof COLUMNS)[number], PointPackageCsvChange> = {
  maxRows: 20,
  columns: COLUMNS,
  rowSchema: v.pipe(
    cellsSchema,
    requiredWhen<Cells>("pointPackageId", (cells) => !isCreate(cells)),
    requiredWhen<Cells>("expectedVersion", (cells) => !isCreate(cells)),
    requiredWhen<Cells>("name", isSave),
    requiredWhen<Cells>("status", isSave),
    requiredWhen<Cells>("isPublic", isSave),
    requiredWhen<Cells>("components", isSave),
    blankWhen<Cells>(SETTING_COLUMNS, (cells) => !isSave(cells)),
    v.transform(
      ({ operation, pointPackageId, expectedVersion, ...cells }): PointPackageCsvChange => {
        if (operation === "DELETE") {
          return { operation, id: pointPackageId!, expectedVersion: expectedVersion! };
        }
        const settings = {
          name: cells.name!,
          description: cells.description ?? null,
          relatedUrl: cells.relatedUrl ?? [],
          status: cells.status!,
          isPublic: cells.isPublic!,
          components: cells.components!,
        };
        return pointPackageId === undefined
          ? { operation: "CREATE", settings }
          : {
              operation: "UPDATE",
              id: pointPackageId,
              expectedVersion: expectedVersion!,
              settings,
            };
      },
    ),
  ),
};
