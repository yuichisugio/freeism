import type {
  AutoDistributionMode,
  EvaluationCriterionStatus,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import { formatAmount } from "../../domain/money/amount";
import {
  describeSubstitutionSource,
  type MonthlyEvaluationMode,
  type SubstitutionSourceView,
} from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { toRfc3339 } from "../../domain/time/rfc3339";
import { describePerson, type PersonView } from "../../domain/users/points-user";
import type { MonthlyEvaluationSettingRepository } from "../ports/monthly-evaluation-setting-repository";
import type { UserRepository } from "../ports/user-repository";
import { type AdminView, canManage, describeAdmin } from "../target-admins/target-admins";
import { UsecaseError } from "../usecase-error";
import type { EvaluationCriterionManagementDependencies } from "./find-managed-evaluation-criterion";

/**
 * 月別評価方式の1ページの件数。
 */
const MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE = 20;

/**
 * 月別評価方式の1件。
 * 代用評価の月だけが、係数と代用元を持つ。
 */
export type MonthlyEvaluationSettingProfileItem = {
  evaluationMonth: string;
  evaluationMode: MonthlyEvaluationMode;
  version: number;
} & ({} | { coefficient: string; source: SubstitutionSourceView });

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
  monthlyEvaluationSettings: MonthlyEvaluationSettingProfileItem[];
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
 * 月別評価方式は評価対象月の新しい順に20件ずつ返し、`evaluationMonth`でその月へ絞り込む。
 * 代用元は、公開か閲覧者がその代用元を管理できる場合だけ名前とIDを返す。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 * @see ../../http/routes/evaluation-criterion-routes.worker.test.ts
 */
export async function getEvaluationCriterion(
  {
    criteria,
    admins,
    users,
    monthlySettings,
  }: EvaluationCriterionManagementDependencies & {
    users: UserRepository;
    monthlySettings: Pick<MonthlyEvaluationSettingRepository, "listSettings">;
  },
  {
    id,
    viewerId,
    page,
    evaluationMonth,
  }: { id: string; viewerId: string | null; page: number; evaluationMonth?: string },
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
  const settings = await monthlySettings.listSettings({
    evaluationCriterionId: criterion.id,
    evaluationMonth,
    viewerId,
    offset: (page - 1) * MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE,
    limit: MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE + 1,
  });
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
    monthlyEvaluationSettings: settings
      .slice(0, MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE)
      .map(({ evaluationMonth: month, evaluationMode, version, coefficient, source }) => ({
        evaluationMonth: month,
        evaluationMode,
        version,
        ...(coefficient === null || source === null
          ? {}
          : { coefficient: formatAmount(coefficient), source: describeSubstitutionSource(source) }),
      })),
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
    pageInfo: {
      page,
      pageSize: MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE,
      hasNext: settings.length > MONTHLY_EVALUATION_SETTINGS_PAGE_SIZE,
    },
  };
}
