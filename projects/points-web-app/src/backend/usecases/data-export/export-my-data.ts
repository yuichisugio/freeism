import {
  DATA_EXPORT_BYTE_LIMIT,
  DATA_EXPORT_FORMAT_VERSION,
  type DataExportDocument,
} from "../../../shared/contracts/data-export";
import {
  describeEvaluationCriterionSettings,
  describeExchangeRateSettings,
  describeOAuthClientSettings,
  describePointPackageRegistration,
  describePointPackageSettings,
  describeProfileSettings,
  serializeDataExport,
} from "../../domain/data-export/data-export-document";
import { describeMonthlySetting } from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import {
  correctionTargetIdsOf,
  describeHistoryUnit,
  groupHistoryUnits,
  HISTORY_KIND_OF_ENTRY_TYPE,
  type PointHistoryItem,
  type PointHistoryRow,
} from "../../domain/points/point-history";
import { toRfc3339 } from "../../domain/time/rfc3339";
import { describeNotificationDetail } from "../notifications/my-notifications";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type { DataExportRepository, DataExportSnapshot } from "../ports/data-export-repository";
import type { PointHistoryRepository } from "../ports/point-history-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 履歴を1回で読む実行単位の件数。
 */
const LEDGER_PAGE_SIZE = 1_000;

/**
 * 出力する文字列のUTF-8のバイト数を数える符号化器。
 */
const UTF8_ENCODER = new TextEncoder();

/**
 * 履歴の変更の1件の雛形。
 * 長さの決まった日時のほかは値を空とし、省くことがある項目は含めない。
 */
const CHANGE_TEMPLATE = {
  evaluationCriterionId: "",
  name: "",
  deltaAmount: "",
  firstLedgerEntryId: "",
  receivedAt: toRfc3339(0),
};

/**
 * 変更を`changeCount`件持つ、履歴の実行単位の1件の雛形。
 * 値は出力し得る最も短いものとし、省くことがある項目は含めない。
 */
function unitTemplateOf(changeCount: number) {
  return {
    kind: "",
    isCorrection: true,
    occurredAt: toRfc3339(0),
    evaluationMonth: "",
    evaluationAt: "",
    changes: Array.from({ length: changeCount }, () => CHANGE_TEMPLATE),
  };
}

/**
 * 実行単位の一覧を、エクスポートの文書と同じ字下げの位置で整形したバイト数を返す。
 */
function ledgerEntriesBytesOf(units: readonly unknown[]): number {
  return UTF8_ENCODER.encode(JSON.stringify({ reference: { ledgerEntries: units } }, null, 2))
    .length;
}

/**
 * 履歴の変更1件が、値の文字列のほかに必ず出力するバイト数（項目名・字下げ・区切り・受領日時）。
 */
const CHANGE_BYTE_FLOOR =
  ledgerEntriesBytesOf([unitTemplateOf(2)]) - ledgerEntriesBytesOf([unitTemplateOf(1)]);

/**
 * 履歴の実行単位1件が、変更のほかに必ず出力するバイト数（項目名・字下げ・区切り・確定日時）。
 */
const UNIT_BYTE_FLOOR =
  ledgerEntriesBytesOf([unitTemplateOf(1), unitTemplateOf(1)]) -
  ledgerEntriesBytesOf([unitTemplateOf(1)]) -
  CHANGE_BYTE_FLOOR;

/**
 * JSONエクスポートが使う保存先と、その実行のD1の呼び出しの予算。
 */
export interface ExportMyDataDependencies {
  dataExports: DataExportRepository;
  pointHistory: PointHistoryRepository;
  budget: D1CallBudget;
}

/**
 * 本人のデータを、エクスポート形式の整形済みJSONのUTF-8のバイト列で返す。
 * 設定と参照データを1回で読み、履歴を1,000実行単位ずつ新しい順に読み、最後に訂正の前後の額に使う行を1回で読む。
 * 整形後のJSONが5MiBを超える場合と、履歴を読み切る前にD1の呼び出しの予算が尽きる場合は`DATA_EXPORT_TOO_LARGE`とする。
 * 出力日時は取得を始めた日時とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 * @see ../../http/routes/data-export-routes.worker.test.ts
 */
export async function getDataExport(
  { dataExports, pointHistory, budget }: ExportMyDataDependencies,
  { userId, now }: { userId: string; now: number },
): Promise<Uint8Array<ArrayBuffer>> {
  const snapshot = await dataExports.loadSnapshot(userId);
  const ledgerEntries = await readLedgerEntries(pointHistory, budget, userId);
  const bytes = serializeDataExport({
    formatVersion: DATA_EXPORT_FORMAT_VERSION,
    exportedAt: toRfc3339(now),
    settings: describeSettings(snapshot),
    reference: describeReference(snapshot, ledgerEntries),
  } satisfies DataExportDocument);
  if (bytes === null) throw new UsecaseError("DATA_EXPORT_TOO_LARGE");
  return bytes;
}

// --------------------------------------------------

/**
 * 復元できる設定の区画を組み立てる。
 */
function describeSettings(snapshot: DataExportSnapshot) {
  return {
    profile: describeProfileSettings(snapshot.user, snapshot.pointAccounts),
    pointPackageRegistration: describePointPackageRegistration(snapshot.autoDistributionSetting),
    evaluationCriteria: snapshot.evaluationCriteria.map(describeEvaluationCriterionSettings),
    pointPackages: snapshot.pointPackages.map(describePointPackageSettings),
    exchangeRates: snapshot.exchangeRates.map(describeExchangeRateSettings),
    oauthClients: snapshot.oauthClients.map(describeOAuthClientSettings),
  };
}

/**
 * 参照用データの区画を、本人用の取得APIが本人に返す項目で組み立てる。
 * 管理者所属は、`appAdmin`なら全体管理者を先頭に加える。
 * 外部アプリへのOAuth認可は、標準の`getOAuthConsents`の項目とする。
 */
function describeReference(snapshot: DataExportSnapshot, ledgerEntries: PointHistoryItem[]) {
  const { user } = snapshot;
  return {
    user: {
      userId: user.id,
      pointsStatus: user.pointsStatus,
      createdAt: toRfc3339(user.createdAt),
    },
    pointAccounts: snapshot.pointAccounts,
    ledgerEntries,
    monthlyEvaluationSettings: snapshot.monthlyEvaluationSettings.map((setting) => ({
      evaluationCriterionId: setting.evaluationCriterionId,
      ...describeMonthlySetting(setting),
    })),
    notifications: snapshot.notifications.map(describeNotificationDetail),
    adminMemberships: [
      ...(user.isAppAdmin ? [{ targetType: "APP" as const, targetId: null, name: null }] : []),
      ...snapshot.adminMemberships,
    ],
    loginAccounts: snapshot.loginAccounts.map(({ createdAt, updatedAt, ...loginAccount }) => ({
      ...loginAccount,
      createdAt: toRfc3339(createdAt),
      updatedAt: toRfc3339(updatedAt),
    })),
    accountsLinks: snapshot.accountsLinks,
    oauthAuthorizations: snapshot.oauthAuthorizations.map(
      ({ createdAt, updatedAt, ...authorization }) => ({
        ...authorization,
        createdAt: toRfc3339(createdAt),
        updatedAt: toRfc3339(updatedAt),
      }),
    ),
  };
}

/**
 * 本人に反映済みの全履歴を、履歴APIが本人に返す形で新しい順に読む。
 * 実行単位の並び順の位置で続きを読み、訂正の前後の額に使う行は最後に1回で読む。
 * 整形後の履歴のバイト数の下限の合計が上限を超えた時点と、続きと訂正の行を読む予算が残っていない時点で`DATA_EXPORT_TOO_LARGE`とする。
 */
async function readLedgerEntries(
  pointHistory: PointHistoryRepository,
  budget: D1CallBudget,
  userId: string,
): Promise<PointHistoryItem[]> {
  const units: PointHistoryRow[][] = [];
  let outputBytes = 0;
  for (;;) {
    // 続きの1回と、訂正の行を読む1回を残す。
    if (budget.remainingCalls() < 2) throw new UsecaseError("DATA_EXPORT_TOO_LARGE");
    const last = units.at(-1)?.[0];
    const pageUnits = groupHistoryUnits(
      await pointHistory.listRows({
        userId,
        isOwner: true,
        after:
          last === undefined
            ? undefined
            : {
                createdAt: last.createdAt,
                originLedgerEntryId: last.originLedgerEntryId,
                kind: HISTORY_KIND_OF_ENTRY_TYPE[last.entryType],
                isCorrection: last.isCorrection,
              },
        offset: 0,
        limit: LEDGER_PAGE_SIZE,
      }),
    );
    units.push(...pageUnits);
    outputBytes +=
      pageUnits.length * UNIT_BYTE_FLOOR +
      pageUnits.flat().reduce((sum, row) => sum + changeBytesOf(row), 0);
    if (outputBytes > DATA_EXPORT_BYTE_LIMIT) throw new UsecaseError("DATA_EXPORT_TOO_LARGE");
    if (pageUnits.length < LEDGER_PAGE_SIZE) break;
  }
  const correctionTargetIds = correctionTargetIdsOf(units);
  const chains =
    correctionTargetIds.length === 0 ? [] : await pointHistory.listChains(correctionTargetIds);
  return units.map((unit) => describeHistoryUnit(unit, chains, true));
}

/**
 * 履歴の行を整形した変更1件の、バイト数の下限を求める。
 * 必ず出力するバイト数に、行ごとに長さの変わる文字列（評価軸のID・名前、初回行のID）のUTF-8のバイト数を足す。
 * 整形後のJSONの全バイト数より小さいため、上限を超えたと早く判定するために使う。
 */
function changeBytesOf(row: PointHistoryRow): number {
  return [row.evaluationCriterionId, row.criterionName, row.targetLedgerEntryId].reduce(
    (sum, text) => sum + UTF8_ENCODER.encode(text).length,
    CHANGE_BYTE_FLOOR,
  );
}
