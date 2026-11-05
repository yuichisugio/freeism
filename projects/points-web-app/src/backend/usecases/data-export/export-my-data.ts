import {
  DATA_EXPORT_BYTE_LIMIT,
  DATA_EXPORT_FORMAT_VERSION,
  describeEvaluationCriterionSettings,
  describeExchangeRateSettings,
  describePointPackageRegistration,
  describePointPackageSettings,
  describeProfileSettings,
  serializeDataExport,
} from "../../domain/data-export/data-export-document";
import { describeSubstitutionSource } from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { formatAmount } from "../../domain/money/amount";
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
export async function exportMyData(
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
  });
  if (bytes === null) throw new UsecaseError("DATA_EXPORT_TOO_LARGE");
  return bytes;
}

// --------------------------------------------------

/**
 * 復元できる設定の区画を組み立てる。
 * OAuthクライアントの設定は、OAuth Providerを作るまで空とする。
 */
function describeSettings(snapshot: DataExportSnapshot) {
  return {
    profile: describeProfileSettings(snapshot.user, snapshot.pointAccounts),
    pointPackageRegistration: describePointPackageRegistration(snapshot.autoDistributionSetting),
    evaluationCriteria: snapshot.evaluationCriteria.map(describeEvaluationCriterionSettings),
    pointPackages: snapshot.pointPackages.map(describePointPackageSettings),
    exchangeRates: snapshot.exchangeRates.map(describeExchangeRateSettings),
    oauthClients: [],
  };
}

/**
 * 参照用データの区画を、本人用の取得APIが本人に返す項目で組み立てる。
 * 管理者所属は、`appAdmin`なら全体管理者を先頭に加える。
 * 外部アプリへのOAuth認可は、OAuth Providerを作るまで空とする。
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
    monthlyEvaluationSettings: snapshot.monthlyEvaluationSettings.map(
      ({
        evaluationCriterionId,
        evaluationMonth,
        evaluationMode,
        version,
        coefficient,
        source,
      }) => ({
        evaluationCriterionId,
        evaluationMonth,
        evaluationMode,
        version,
        ...(coefficient === null || source === null
          ? {}
          : { coefficient: formatAmount(coefficient), source: describeSubstitutionSource(source) }),
      }),
    ),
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
    oauthAuthorizations: [],
  };
}

/**
 * 本人に反映済みの全履歴を、履歴APIが本人に返す形で新しい順に読む。
 * 実行単位の並び順の位置で続きを読み、訂正の前後の額に使う行は最後に1回で読む。
 * 出力する文字列のバイト数の合計が上限を超えた時点と、続きと訂正の行を読む予算が残っていない時点で`DATA_EXPORT_TOO_LARGE`とする。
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
    outputBytes += pageUnits.flat().reduce((sum, row) => sum + outputStringBytesOf(row), 0);
    if (outputBytes > DATA_EXPORT_BYTE_LIMIT) throw new UsecaseError("DATA_EXPORT_TOO_LARGE");
    if (pageUnits.length < LEDGER_PAGE_SIZE) break;
  }
  const correctionTargetIds = correctionTargetIdsOf(units);
  const chains =
    correctionTargetIds.length === 0 ? [] : await pointHistory.listChains(correctionTargetIds);
  return units.map((unit) => describeHistoryUnit(unit, chains, true));
}

/**
 * 履歴の行から、出力に必ず含まれる文字列（評価軸のID・名前、初回行のID）のUTF-8のバイト数を求める。
 * 整形後のJSONの全バイト数より小さいため、上限を超えたと早く判定するために使う。
 */
function outputStringBytesOf(row: PointHistoryRow): number {
  return [row.evaluationCriterionId, row.criterionName, row.targetLedgerEntryId].reduce(
    (sum, text) => sum + UTF8_ENCODER.encode(text).length,
    0,
  );
}
