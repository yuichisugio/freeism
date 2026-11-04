import type {
  AutoDistributionMode,
  EvaluationCriterionStatus,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import { formatAmount } from "../../domain/money/amount";
import { describePerson, type PersonView } from "../../domain/users/points-user";
import type { TargetAdmin } from "../ports/target-admin-repository";
import type { UserRepository } from "../ports/user-repository";
import { UsecaseError } from "../usecase-error";
import {
  canManage,
  type EvaluationCriterionManagementDependencies,
} from "./find-managed-evaluation-criterion";

/**
 * 月別評価方式の1ページの件数。
 */
const MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE = 20;

/**
 * 管理者の1人の表示。
 */
export type AdminView = PersonView & { addedAt: string };

/**
 * 評価軸の詳細の表示。
 * 日時はRFC 3339の文字列とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export interface EvaluationCriterionView {
  type: "EVALUATION_CRITERION";
  id: string;
  name: string;
  description: string;
  relatedUrl: string[];
  isPublic: boolean;
  status: EvaluationCriterionStatus;
  editable: boolean;
  transferEnabled: boolean;
  exchangeEnabled: boolean;
  buyNowEnabled: boolean;
  autoDistributionMode: AutoDistributionMode;
  minimumUnit: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  admins: AdminView[];
  updatedBy: PersonView;
  statusChangedBy: PersonView | null;
  statusChangedAt: string | null;
  monthlyEvaluationSettings: never[];
  calculation: {
    evaluationCriterionId: string;
    weight: 1;
    minimumUnit: string;
    status: EvaluationCriterionStatus;
    buyNowEnabled: boolean;
    isPublic: boolean;
    anonymized: false;
    name: string;
  }[];
}

/**
 * 評価軸の詳細と、月別評価方式のページ情報を返す。
 * 公開の軸は誰でも、非公開の軸は管理者と`appAdmin`だけが取得でき、取得できない軸は`RESOURCE_NOT_FOUND`とする。
 * 管理者と`appAdmin`には、非公開の管理者・更新者も表示する。
 * 月別評価方式の設定はまだ保存先がないため、空のページを返す。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 * @see ../../http/routes/evaluation-criterion-routes.worker.test.ts
 */
export async function getEvaluationCriterion(
  {
    criteria,
    admins,
    users,
  }: EvaluationCriterionManagementDependencies & { users: UserRepository },
  { id, viewerId, page }: { id: string; viewerId: string | null; page: number },
) {
  const criterion = await criteria.find(id);
  if (criterion === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  const editable =
    viewerId !== null && canManage(await admins.findAccess(criterion.organizationId, viewerId));
  if (!criterion.isPublic && !editable) throw new UsecaseError("RESOURCE_NOT_FOUND");

  const { statusChangedByUserId } = criterion;
  const people = await users.findPeople(
    statusChangedByUserId === null
      ? [criterion.updatedByUserId]
      : [criterion.updatedByUserId, statusChangedByUserId],
  );
  /**
   * 更新者などの人物を表示する。
   * 退会した利用者もUser行を残すため、記録された人物は必ず存在する。
   */
  const personOf = (userId: string) => describePerson(people.get(userId)!, editable);
  const minimumUnit = formatAmount(criterion.minimumUnit);
  const view: EvaluationCriterionView = {
    type: "EVALUATION_CRITERION",
    id: criterion.id,
    name: criterion.name,
    description: criterion.description,
    relatedUrl: criterion.relatedUrl,
    isPublic: criterion.isPublic,
    status: criterion.status,
    editable,
    transferEnabled: criterion.transferEnabled,
    exchangeEnabled: criterion.exchangeEnabled,
    buyNowEnabled: criterion.buyNowEnabled,
    autoDistributionMode: criterion.autoDistributionMode,
    minimumUnit,
    createdAt: toRfc3339(criterion.createdAt),
    updatedAt: toRfc3339(criterion.updatedAt),
    version: criterion.version,
    admins: (await admins.listAdmins(criterion.organizationId)).map((admin) =>
      describeAdmin(admin, editable),
    ),
    updatedBy: personOf(criterion.updatedByUserId),
    statusChangedBy: statusChangedByUserId === null ? null : personOf(statusChangedByUserId),
    statusChangedAt:
      criterion.statusChangedAt === null ? null : toRfc3339(criterion.statusChangedAt),
    monthlyEvaluationSettings: [],
    calculation: [
      {
        evaluationCriterionId: criterion.id,
        weight: 1,
        minimumUnit,
        status: criterion.status,
        buyNowEnabled: criterion.buyNowEnabled,
        isPublic: criterion.isPublic,
        anonymized: false,
        name: criterion.name,
      },
    ],
  };
  return {
    view,
    pageInfo: { page, pageSize: MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE, hasNext: false },
  };
}

/**
 * 管理者の1人を、閲覧者に表示できる形にする。
 * 対象の管理者・`appAdmin`が閲覧する管理用の範囲（`revealsPrivate`）では、非公開の人物も表示する。
 */
export function describeAdmin(admin: TargetAdmin, revealsPrivate: boolean): AdminView {
  return { ...describePerson(admin, revealsPrivate), addedAt: toRfc3339(admin.addedAt) };
}

/**
 * Unixミリ秒を、RFC 3339のUTCの日時にする。
 */
function toRfc3339(time: number): string {
  return new Date(time).toISOString();
}
