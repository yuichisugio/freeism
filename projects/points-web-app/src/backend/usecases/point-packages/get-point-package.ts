import type { EvaluationCriterionStatus } from "../../domain/evaluation-criteria/evaluation-criterion";
import { formatAmount } from "../../domain/money/amount";
import {
  anonymousLabelOf,
  componentKeyOf,
  type PointPackageComponentType,
  type PointPackageStatus,
} from "../../domain/point-packages/point-package";
import { expandPointPackage } from "../../domain/point-packages/point-package-expansion";
import { toRfc3339 } from "../../domain/time/rfc3339";
import { describePerson, type PersonView } from "../../domain/users/points-user";
import type { ComponentTarget } from "../ports/point-package-repository";
import type { UserRepository } from "../ports/user-repository";
import { type AdminView, canManage, describeAdmin } from "../target-admins/target-admins";
import { UsecaseError } from "../usecase-error";
import type { PointPackageManagementDependencies } from "./find-managed-point-package";

/**
 * 直接の構成要素の1件の表示。
 * 匿名表示の要素は、匿名名と割合を持ち、IDは管理用の範囲だけで持つ。
 */
export interface PointPackageComponentView {
  type: PointPackageComponentType;
  weight: number;
  displayOrder: number;
  anonymized: boolean;
  name: string;
  evaluationCriterionId?: string;
  pointPackageId?: string;
  status?: ComponentTarget["status"];
}

/**
 * 子パッケージまで展開した評価軸の1件の表示。
 * 匿名表示の軸も、名前を除く全項目を持つ。
 */
export interface PointPackageCalculationView {
  evaluationCriterionId: string;
  weight: number;
  minimumUnit: string;
  status: EvaluationCriterionStatus;
  buyNowEnabled: boolean;
  isPublic: boolean;
  anonymized: boolean;
  name: string;
}

/**
 * パッケージの詳細の表示。
 * 日時はRFC 3339の文字列とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 */
export interface PointPackageView {
  type: "POINT_PACKAGE";
  id: string;
  name: string;
  description: string | null;
  relatedUrl: string[];
  isPublic: boolean;
  status: PointPackageStatus;
  editable: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
  admins: AdminView[];
  updatedBy: PersonView;
  totalWeight: number;
  components: PointPackageComponentView[];
  calculation: PointPackageCalculationView[];
}

/**
 * パッケージの詳細と、直接の構成要素のページ情報を返す。
 * 公開のパッケージは誰でも、非公開のパッケージは管理者と`appAdmin`だけが取得でき、取得できないパッケージは`RESOURCE_NOT_FOUND`とする。
 * 構成要素は、閲覧者が閲覧できない非公開の要素を匿名名で示し、管理用の範囲では匿名の要素にもIDを返す。
 * `calculation`は現在の時刻で停止中のパッケージも含めて展開し、展開が上限を超えれば`POINT_PACKAGE_LIMIT_EXCEEDED`とする。
 * 親の管理権限だけでは、構成要素と`calculation`の匿名表示を外さない。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 * @see ../../http/routes/point-package-routes.worker.test.ts
 */
export async function getPointPackage(
  { pointPackages, admins, users }: PointPackageManagementDependencies & { users: UserRepository },
  {
    id,
    viewerId,
    page,
    pageSize,
  }: { id: string; viewerId: string | null; page: number; pageSize: number },
) {
  const pointPackage = await pointPackages.find(id);
  if (pointPackage === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  const editable =
    viewerId !== null && canManage(await admins.findAccess(pointPackage.organizationId, viewerId));
  if (!pointPackage.isPublic && !editable) throw new UsecaseError("RESOURCE_NOT_FOUND");

  const expansion = await expandPointPackage(pointPackages, pointPackage, {
    referenceAt: Date.now(),
    excludesInactivePackages: false,
  });
  // 保存済みの構成は保存時に循環を拒否しているため、失敗は上限の超過とする。
  if (!expansion.ok) throw new UsecaseError("POINT_PACKAGE_LIMIT_EXCEEDED");
  const targets = await pointPackages.findComponentTargets(viewerId, [
    ...pointPackage.components,
    ...expansion.weights.map(({ evaluationCriterionId }) => ({
      type: "AXIS" as const,
      id: evaluationCriterionId,
    })),
  ]);
  /**
   * 構成要素の現在の情報を返す。
   * 構成から参照される評価軸・パッケージは削除できないため、必ず存在する。
   */
  const targetOf = (component: Parameters<typeof componentKeyOf>[0]) =>
    targets.get(componentKeyOf(component))!;

  const start = (page - 1) * pageSize;
  const components = pointPackage.components
    .map((component, displayOrder) => ({ component, displayOrder }))
    .slice(start, start + pageSize)
    .map(({ component, displayOrder }): PointPackageComponentView => {
      const target = targetOf(component);
      const anonymized = isAnonymized(target);
      const idField = component.type === "AXIS" ? "evaluationCriterionId" : "pointPackageId";
      return {
        type: component.type,
        weight: component.weight,
        displayOrder,
        anonymized,
        name: anonymized ? anonymousNameOf(displayOrder, component.type) : target.name,
        ...(anonymized && !editable ? {} : { [idField]: component.id }),
        ...(anonymized ? {} : { status: target.status }),
      };
    });
  const calculation = expansion.weights.map(
    ({ evaluationCriterionId, weight }, index): PointPackageCalculationView => {
      // 評価軸のキーで引いた情報は、評価軸の情報になる。
      const target = targetOf({ type: "AXIS", id: evaluationCriterionId }) as AxisTarget;
      const anonymized = isAnonymized(target);
      return {
        evaluationCriterionId,
        weight,
        minimumUnit: formatAmount(target.minimumUnit),
        status: target.status,
        buyNowEnabled: target.buyNowEnabled,
        isPublic: target.isPublic,
        anonymized,
        name: anonymized ? anonymousNameOf(index, "AXIS") : target.name,
      };
    },
  );

  const people = await users.findPeople([pointPackage.updatedByUserId]);
  const view: PointPackageView = {
    type: "POINT_PACKAGE",
    id: pointPackage.id,
    name: pointPackage.name,
    description: pointPackage.description,
    relatedUrl: pointPackage.relatedUrl,
    isPublic: pointPackage.isPublic,
    status: pointPackage.status,
    editable,
    createdAt: toRfc3339(pointPackage.createdAt),
    updatedAt: toRfc3339(pointPackage.updatedAt),
    version: pointPackage.version,
    admins: (await admins.listAdmins(pointPackage.organizationId)).map((admin) =>
      describeAdmin(admin, editable),
    ),
    // 退会した利用者もUser行を残すため、記録された更新者は必ず存在する。
    updatedBy: describePerson(people.get(pointPackage.updatedByUserId)!, editable),
    totalWeight: pointPackage.components.reduce((sum, { weight }) => sum + weight, 0),
    components,
    calculation,
  };
  return {
    view,
    pageInfo: { page, pageSize, hasNext: pointPackage.components.length > start + pageSize },
  };
}

// --------------------------------------------------

/**
 * 評価軸の構成要素の情報。
 */
type AxisTarget = Extract<ComponentTarget, { type: "AXIS" }>;

/**
 * 構成要素を匿名表示するか（閲覧者が管理できない非公開の要素か）を判定する。
 */
function isAnonymized(target: ComponentTarget): boolean {
  return !target.isPublic && !target.manageable;
}

/**
 * 一覧の位置（0始まり）と種類から、「匿名Bの評価軸」などの匿名名を作る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */
function anonymousNameOf(index: number, type: PointPackageComponentType): string {
  return `匿名${anonymousLabelOf(index)}の${type === "AXIS" ? "評価軸" : "パッケージ"}`;
}
