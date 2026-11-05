import type BigNumber from "bignumber.js";
import { and, asc, desc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import { recipientKeyOf } from "../../../domain/distribution/recipient-key";
import type { MonthlyEvaluationMode } from "../../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { toTicks } from "../../../domain/money/amount-ticks";
import type { MonthlyEvaluationRoot } from "../../../domain/substitution/monthly-evaluation-proposal";
import type {
  CriterionMonth,
  MonthlyEvaluationSettingCommitOutcome,
  MonthlyEvaluationSettingListRow,
  MonthlyEvaluationSettingMonthCommit,
  MonthlyEvaluationSettingRepository,
  MonthlyEvaluationSettingSnapshot,
  MonthlyEvaluationSettingState,
  MonthlyEvaluationSettingVersion,
  StoredSubstitutionSourceEvaluation,
  SubstitutionInputQuery,
} from "../../../usecases/ports/monthly-evaluation-setting-repository";
import { isNotNullViolation, isUniqueViolation } from "../d1-errors";
import { correctionTrigger } from "../schema/correction-trigger";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import {
  monthlyEvaluationSetting,
  monthlyEvaluationSettingVersion,
} from "../schema/monthly-evaluation-setting";
import { pointLedgerEntry } from "../schema/point-ledger";
import {
  progressIdempotencyResultQueries,
  saveIdempotencyResultQueries,
} from "./d1-idempotency-result-repository";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { manageableBy } from "./manageable-sql";

/**
 * 評価結果（根）と、代用の計算元にする行の種別。
 * 引き落とし・不成立の行は、受け取った額ではないため含めない。
 */
const ROOT_ENTRY_TYPES = ["DIRECT_EVALUATION", "SUBSTITUTION_EVALUATION"] as const;
export const CONTRIBUTION_ENTRY_TYPES = [...ROOT_ENTRY_TYPES, "DISTRIBUTION_CREDIT"] as const;

/**
 * D1の月別設定・そのバージョン・訂正の契機・`point_ledger_entry`を読み書きする、月別設定の保存先。
 * 組・月・IDの一覧は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 * @see ../../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 */
export class D1MonthlyEvaluationSettingRepository implements MonthlyEvaluationSettingRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findStates(pairs: readonly CriterionMonth[]): Promise<MonthlyEvaluationSettingState[]> {
    if (pairs.length === 0) return [];
    const [settings, versions] = await this.db.batch([
      this.settingsQuery(pairs),
      this.versionsQuery(pairs),
    ]);
    return statesOf(pairs, settings, versions);
  }

  async findSnapshot({
    targets,
    sources,
    actorUserId,
    idempotencyKey,
  }: Parameters<
    MonthlyEvaluationSettingRepository["findSnapshot"]
  >[0]): Promise<MonthlyEvaluationSettingSnapshot> {
    const pairs = [...targets, ...sources];
    const evaluationMonths = [...new Set(targets.map(({ evaluationMonth }) => evaluationMonth))];
    const version = monthlyEvaluationSettingVersion;
    const targetSourceIds = this.db
      .select({ id: version.sourceEvaluationCriterionId })
      .from(version)
      .where(inJsonPairs(version.targetEvaluationCriterionId, version.evaluationMonth, targets));
    const [settings, versions, edges, openTriggers, criteria, requestVersions] =
      await this.db.batch([
        this.settingsQuery(pairs),
        this.versionsQuery(pairs),
        // drizzleの生のSQLはbatchでパラメーターを結び付けられないため、CTEを副問い合わせにして選ぶ。
        this.db
          .select({
            evaluationMonth: sql<string>`edges.evaluation_month`,
            evaluationCriterionId: sql<string>`edges.criterion_id`,
            sourceEvaluationCriterionId: sql<string>`edges.source_id`,
          })
          .from(sql`(${substitutionChainSql(sources)}) AS edges`),
        this.db
          .select({
            evaluationCriterionId: version.targetEvaluationCriterionId,
            evaluationMonth: version.evaluationMonth,
            sourceEvaluationCriterionId: version.sourceEvaluationCriterionId,
          })
          .from(correctionTrigger)
          .innerJoin(version, eq(version.id, correctionTrigger.monthlyEvaluationSettingVersionId))
          .where(
            and(
              isNull(correctionTrigger.completedAt),
              inJsonArray(version.evaluationMonth, evaluationMonths),
            ),
          ),
        this.db
          .select({
            id: evaluationCriterion.id,
            name: evaluationCriterion.name,
            isPublic: evaluationCriterion.isPublic,
            manageable: manageableBy(
              this.db,
              actorUserId,
              evaluationCriterion.organizationId,
            ).mapWith(Boolean),
          })
          .from(evaluationCriterion)
          .where(
            or(
              inJsonArray(
                evaluationCriterion.id,
                sources.map(({ evaluationCriterionId: id }) => id),
              ),
              inArray(evaluationCriterion.id, targetSourceIds),
            ),
          ),
        // 一意索引`(actor_user_id, idempotency_key, …)`で引く。
        this.db
          .select({
            evaluationCriterionId: version.targetEvaluationCriterionId,
            evaluationMonth: version.evaluationMonth,
            confirmationHash: version.confirmationHash,
          })
          .from(version)
          .where(
            idempotencyKey === null
              ? sql`0`
              : and(
                  eq(version.actorUserId, actorUserId),
                  eq(version.idempotencyKey, idempotencyKey),
                ),
          ),
      ]);
    return {
      states: statesOf(pairs, settings, versions),
      substitutionEdges: edges,
      openTriggers,
      criteria,
      requestVersions,
    };
  }

  async findMonthResults({
    targets,
    inputs,
  }: Parameters<MonthlyEvaluationSettingRepository["findMonthResults"]>[0]): Promise<{
    roots: MonthlyEvaluationRoot[][];
    inputs: StoredSubstitutionSourceEvaluation[][];
  }> {
    const [rootRows, ...inputRows] = await this.db.batch([
      this.rootsQuery(targets),
      ...substitutionInputQueries(this.db, inputs),
    ]);
    const roots = new Map<string, MonthlyEvaluationRoot[]>(
      targets.map((target) => [pairKeyOf(target), []]),
    );
    for (const {
      evaluationCriterionId,
      evaluationMonth,
      amounts,
      unit,
      userId,
      recipientKey,
      ...row
    } of rootRows) {
      roots.get(pairKeyOf({ evaluationCriterionId, evaluationMonth: evaluationMonth! }))!.push({
        ...row,
        entryType: row.entryType as MonthlyEvaluationRoot["entryType"],
        recipientKey: identityOf(userId, recipientKey!),
        currentTicks: sumOfAmounts(amounts),
        unitTicks: toTicks(unit),
      });
    }
    return {
      roots: targets.map((target) => roots.get(pairKeyOf(target))!),
      inputs: inputRows.map(sourceEvaluationsOf),
    };
  }

  async hasRequestRows(actorUserId: string, idempotencyKey: string): Promise<boolean> {
    const version = monthlyEvaluationSettingVersion;
    // 一意索引`(actor_user_id, idempotency_key, …)`で引く。
    const [versions, inputRows] = await this.db.batch([
      this.db
        .select({ id: version.id })
        .from(version)
        .where(
          and(eq(version.actorUserId, actorUserId), eq(version.idempotencyKey, idempotencyKey)),
        )
        .limit(1),
      this.db
        .select({ id: pointLedgerEntry.id })
        .from(pointLedgerEntry)
        .where(
          and(
            eq(pointLedgerEntry.actorUserId, actorUserId),
            eq(pointLedgerEntry.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1),
    ]);
    return versions.length + inputRows.length > 0;
  }

  async commitMonth(
    commit: MonthlyEvaluationSettingMonthCommit,
  ): Promise<MonthlyEvaluationSettingCommitOutcome> {
    const { evaluationCriterionId, evaluationMonth, version, triggerId, committedAt, result } =
      commit;
    const [first, ...rest] = [
      // 契機は元取引と同じ位置の順に並べるため、契機の位置より後の元取引・契機がないことを先に確かめる。
      ...(triggerId === null
        ? []
        : originPositionGuardQueries(this.db, { at: version.effectiveAt, id: triggerId })),
      this.inProgressGuardQuery(commit),
      this.settingQuery(commit),
      this.db.insert(monthlyEvaluationSettingVersion).values({
        ...version,
        targetEvaluationCriterionId: evaluationCriterionId,
        evaluationMonth,
      }),
      ...(commit.start
        ? saveIdempotencyResultQueries(this.db, result)
        : progressIdempotencyResultQueries(this.db, result)),
      // 契機は、バージョンと冪等性の結果を参照するため、それらの後に入れる。
      ...(triggerId === null
        ? []
        : [
            this.db.insert(correctionTrigger).values({
              id: triggerId,
              kind: "MONTHLY_EVALUATION_SETTING",
              monthlyEvaluationSettingVersionId: version.id,
              idempotencyResultId: result.id,
              referenceAt: version.effectiveAt,
              createdAt: committedAt,
            }),
          ]),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (
        isNotNullViolation(error, "monthly_evaluation_setting.version") ||
        isUniqueViolation(
          error,
          "monthly_evaluation_setting.target_evaluation_criterion_id, monthly_evaluation_setting.evaluation_month",
        )
      ) {
        return "VERSION_CONFLICT";
      }
      if (isNotNullViolation(error, "correction_trigger.created_at")) return "IN_PROGRESS";
      if (isOriginPositionInverted(error)) return "POSITION_INVERTED";
      if (isUniqueViolation(error)) return "DUPLICATE";
      throw error;
    }
  }

  async listSettings({
    evaluationCriterionId,
    evaluationMonth,
    offset,
    limit,
  }: Parameters<MonthlyEvaluationSettingRepository["listSettings"]>[0]): Promise<
    MonthlyEvaluationSettingListRow[]
  > {
    const rows = await selectMonthlySettings(
      this.db,
      and(
        eq(monthlyEvaluationSetting.targetEvaluationCriterionId, evaluationCriterionId),
        evaluationMonth === undefined
          ? undefined
          : eq(monthlyEvaluationSetting.evaluationMonth, evaluationMonth),
      )!,
    )
      .orderBy(desc(monthlyEvaluationSetting.evaluationMonth))
      .limit(limit)
      .offset(offset);
    return rows.map(toMonthlySettingListRow);
  }

  // --------------------------------------------------

  /**
   * 組ごとの設定の`version`を読む問い合わせ。
   */
  private settingsQuery(pairs: readonly CriterionMonth[]) {
    return this.db
      .select({
        evaluationCriterionId: monthlyEvaluationSetting.targetEvaluationCriterionId,
        evaluationMonth: monthlyEvaluationSetting.evaluationMonth,
        version: monthlyEvaluationSetting.version,
      })
      .from(monthlyEvaluationSetting)
      .where(
        inJsonPairs(
          monthlyEvaluationSetting.targetEvaluationCriterionId,
          monthlyEvaluationSetting.evaluationMonth,
          pairs,
        ),
      );
  }

  /**
   * 組ごとの全バージョンを、適用開始時刻の古い順に読む問い合わせ。
   */
  private versionsQuery(pairs: readonly CriterionMonth[]) {
    const version = monthlyEvaluationSettingVersion;
    return this.db
      .select({
        id: version.id,
        evaluationCriterionId: version.targetEvaluationCriterionId,
        evaluationMonth: version.evaluationMonth,
        evaluationMode: version.evaluationMode,
        sourceEvaluationCriterionId: version.sourceEvaluationCriterionId,
        coefficient: version.coefficient,
        effectiveAt: version.effectiveAt,
      })
      .from(version)
      .where(inJsonPairs(version.targetEvaluationCriterionId, version.evaluationMonth, pairs))
      .orderBy(asc(version.effectiveAt));
  }

  /**
   * 付与先と評価対象月の各組の評価結果（根）の増減対象を、現在額と基準時刻の付与先の最小単位とともに読む問い合わせ。
   * 根の基準時刻は元取引（代用評価なら組の最初の根）の確定日時とする。
   */
  private rootsQuery(targets: readonly CriterionMonth[]) {
    const root = alias(pointLedgerEntry, "root");
    const origin = alias(pointLedgerEntry, "origin");
    const sourceEntry = alias(pointLedgerEntry, "source_entry");
    const target = alias(pointLedgerEntry, "target");
    const unit = alias(evaluationCriterionVersion, "unit");
    return this.db
      .select({
        // 代用元の行の評価軸の列と名前が重なるため、別名で選ぶ。
        evaluationCriterionId: sql<string>`${root.evaluationCriterionId}`.as(
          "root_evaluation_criterion_id",
        ),
        evaluationMonth: root.evaluationMonth,
        entryType: root.entryType,
        createdAt: root.createdAt,
        userId: root.userId,
        recipientKey: root.recipientKey,
        substitutionSourceLedgerEntryId: root.substitutionSourceLedgerEntryId,
        substitutionSourceCriterionId: sourceEntry.evaluationCriterionId,
        amounts: sql<string>`(${this.db
          .select({ amounts: sql`json_group_array(${target.deltaAmount})` })
          .from(target)
          .where(eq(target.targetLedgerEntryId, root.id))})`,
        unit: sql<string>`(${this.db
          .select({ minimumUnit: unit.minimumUnit })
          .from(unit)
          .where(
            and(
              eq(unit.evaluationCriterionId, root.evaluationCriterionId),
              sql`${unit.effectiveAt} <= ${origin.createdAt}`,
            ),
          )
          .orderBy(desc(unit.effectiveAt))
          .limit(1)})`,
      })
      .from(root)
      .innerJoin(origin, eq(origin.id, root.originLedgerEntryId))
      .leftJoin(sourceEntry, eq(sourceEntry.id, root.substitutionSourceLedgerEntryId))
      .where(
        and(
          inJsonPairs(root.evaluationCriterionId, root.evaluationMonth, targets),
          eq(root.id, root.targetLedgerEntryId),
          inArray(root.entryType, ROOT_ENTRY_TYPES),
        ),
      );
  }

  /**
   * 1か月の本体のbatchで、その月か、その月を代用元にする月に未完了の契機があれば、NOT NULLの違反でbatch全体を取り消す文。
   */
  private inProgressGuardQuery({ evaluationCriterionId, evaluationMonth }: CriterionMonth) {
    const version = monthlyEvaluationSettingVersion;
    return this.db
      .update(correctionTrigger)
      .set({ createdAt: sql`NULL` })
      .where(
        and(
          isNull(correctionTrigger.completedAt),
          inArray(
            correctionTrigger.monthlyEvaluationSettingVersionId,
            this.db
              .select({ id: version.id })
              .from(version)
              .where(
                and(
                  eq(version.evaluationMonth, evaluationMonth),
                  or(
                    eq(version.targetEvaluationCriterionId, evaluationCriterionId),
                    eq(version.sourceEvaluationCriterionId, evaluationCriterionId),
                  ),
                ),
              ),
          ),
        ),
      );
  }

  /**
   * 設定を作るか、現在の`version`が`expectedVersion`の場合だけ1増やす文。
   * 作るときに設定が既にあれば一意の違反、増やすときに`version`が違えばNOT NULLの違反で、batch全体を取り消す。
   */
  private settingQuery({
    evaluationCriterionId,
    evaluationMonth,
    expectedVersion,
    committedAt,
  }: MonthlyEvaluationSettingMonthCommit) {
    if (expectedVersion === null) {
      return this.db.insert(monthlyEvaluationSetting).values({
        targetEvaluationCriterionId: evaluationCriterionId,
        evaluationMonth,
        version: 1,
        createdAt: committedAt,
        updatedAt: committedAt,
      });
    }
    return this.db
      .update(monthlyEvaluationSetting)
      .set({
        version: sql`CASE WHEN ${monthlyEvaluationSetting.version} = ${expectedVersion} THEN ${expectedVersion + 1} END`,
        updatedAt: committedAt,
      })
      .where(
        and(
          eq(monthlyEvaluationSetting.targetEvaluationCriterionId, evaluationCriterionId),
          eq(monthlyEvaluationSetting.evaluationMonth, evaluationMonth),
        ),
      );
  }
}

// --------------------------------------------------

/**
 * 条件に合う組の月別設定を、最新のバージョンの方式・係数と代用元の評価軸とともに読む問い合わせを作る。
 * 並び順と件数は、使う側で足す。
 * 評価軸の月別設定の一覧と、JSONエクスポートで使う。
 */
export function selectMonthlySettings(db: DrizzleD1Database, condition: SQL) {
  const latest = alias(monthlyEvaluationSettingVersion, "latest");
  const source = alias(evaluationCriterion, "source");
  return db
    .select({
      evaluationCriterionId: monthlyEvaluationSetting.targetEvaluationCriterionId,
      evaluationMonth: monthlyEvaluationSetting.evaluationMonth,
      version: monthlyEvaluationSetting.version,
      evaluationMode: latest.evaluationMode,
      coefficient: latest.coefficient,
      sourceId: source.id,
      sourceName: source.name,
      sourceIsPublic: source.isPublic,
    })
    .from(monthlyEvaluationSetting)
    .innerJoin(
      latest,
      eq(
        latest.id,
        latestMonthlyVersionId(
          db,
          monthlyEvaluationSetting.targetEvaluationCriterionId,
          monthlyEvaluationSetting.evaluationMonth,
        ),
      ),
    )
    .leftJoin(source, eq(source.id, latest.sourceEvaluationCriterionId))
    .where(condition);
}

/**
 * `selectMonthlySettings()`で読んだ行を、付与先の評価軸のIDを持つ月別設定の一覧の1件にする。
 */
export function toMonthlySettingListRow({
  sourceId,
  sourceName,
  sourceIsPublic,
  ...row
}: {
  evaluationCriterionId: string;
  evaluationMonth: string;
  version: number;
  evaluationMode: MonthlyEvaluationMode;
  coefficient: BigNumber | null;
  sourceId: string | null;
  sourceName: string | null;
  sourceIsPublic: boolean | null;
}): MonthlyEvaluationSettingListRow & { evaluationCriterionId: string } {
  return {
    ...row,
    source:
      sourceId === null ? null : { id: sourceId, name: sourceName!, isPublic: sourceIsPublic! },
  };
}

/**
 * 組の最新のバージョンのIDを、索引`(target_evaluation_criterion_id, evaluation_month, effective_at)`で引く副問い合わせ。
 */
function latestMonthlyVersionId(
  db: DrizzleD1Database,
  evaluationCriterionId: AnySQLiteColumn,
  evaluationMonth: AnySQLiteColumn,
) {
  const effective = alias(monthlyEvaluationSettingVersion, "effective");
  return db
    .select({ id: effective.id })
    .from(effective)
    .where(
      and(
        eq(effective.targetEvaluationCriterionId, evaluationCriterionId),
        eq(effective.evaluationMonth, evaluationMonth),
      ),
    )
    .orderBy(desc(effective.effectiveAt))
    .limit(1);
}

// --------------------------------------------------

/**
 * 代用元の月ごとに、時点までに登録した採用中の元評価と、受取先ごとに受けた額の行を読む問い合わせを返す。
 * 元評価から受けた額は、元評価を元取引とする根と分配の受取の行を、今の帰属ごとに合計する。
 * 新しい組は、確定の原子処理で位置が後の契機と代用元の軸を変え得る契機がないことを照らすため、今の帰属は組の位置の文脈の帰属と一致する。
 * 時点`at`は、元評価の凍結（`at`以前に登録したもの）と採用の判定にだけ使う。
 * 代用評価の組は、組の全行が組の最初の根を元取引とするため、同じ条件で森全体を集計できる。
 * 受領待ちの額は、受領で増減対象の本人が決まるだけで行は増えないため、一度だけ数える。
 * 月別設定の確定の試算と、訂正の契機の計算で使う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
export function substitutionInputQueries(
  db: DrizzleD1Database,
  queries: readonly SubstitutionInputQuery[],
) {
  const sourceEvaluation = alias(pointLedgerEntry, "source_evaluation");
  const row = alias(pointLedgerEntry, "contribution");
  const target = alias(pointLedgerEntry, "contribution_target");
  const groupSource = alias(pointLedgerEntry, "group_source");
  return queries.map(({ evaluationCriterionId, evaluationMonth, at, adoption }) =>
    db
      .select({
        ledgerEntryId: sourceEvaluation.id,
        createdAt: sourceEvaluation.createdAt,
        recipientKey: identitySql(target).as("recipient_identity"),
        amounts: sql<string>`json_group_array(${row.deltaAmount})`,
      })
      .from(sourceEvaluation)
      .innerJoin(
        row,
        and(
          eq(row.originLedgerEntryId, sourceEvaluation.id),
          inArray(row.entryType, CONTRIBUTION_ENTRY_TYPES),
        ),
      )
      .innerJoin(target, eq(target.id, row.targetLedgerEntryId))
      .leftJoin(groupSource, eq(groupSource.id, sourceEvaluation.substitutionSourceLedgerEntryId))
      .where(
        and(
          eq(sourceEvaluation.evaluationCriterionId, evaluationCriterionId),
          eq(sourceEvaluation.evaluationMonth, evaluationMonth),
          eq(sourceEvaluation.id, sourceEvaluation.originLedgerEntryId),
          sql`${sourceEvaluation.createdAt} <= ${at}`,
          adoption.evaluationMode === "DIRECT"
            ? and(
                eq(sourceEvaluation.entryType, "DIRECT_EVALUATION"),
                adoption.adoptedAfter === null
                  ? undefined
                  : sql`${sourceEvaluation.createdAt} > ${adoption.adoptedAfter}`,
              )
            : and(
                eq(sourceEvaluation.entryType, "SUBSTITUTION_EVALUATION"),
                eq(groupSource.evaluationCriterionId, adoption.sourceEvaluationCriterionId),
              ),
        ),
      )
      .groupBy(sourceEvaluation.id, identitySql(target))
      .orderBy(asc(sourceEvaluation.createdAt), asc(sourceEvaluation.id)),
  );
}

/**
 * 対象の初回行`target`の、時刻`contextAt`の文脈での帰属を受取先キーで表す式。
 * `identityAt`と同じく、文脈の時刻以前に受領した対象は受領した本人、それ以外は保存した受取先キーとする。
 * `contextAt`を省略すると今の帰属とし、受領済みの対象は受領した本人とする。
 * @see ../../../domain/distribution/attribution.ts
 */
export function identitySql(
  target: Record<"userId" | "recipientKey" | "receivedAt", AnySQLiteColumn>,
  contextAt?: number,
): SQL<string> {
  const received =
    contextAt === undefined
      ? sql`${target.userId} IS NOT NULL`
      : sql`${target.userId} IS NOT NULL AND ${target.receivedAt} <= ${contextAt}`;
  return sql<string>`CASE WHEN ${received} THEN 'USER:' || ${target.userId} ELSE ${target.recipientKey} END`;
}

/**
 * 増減対象の本人（決まっていなければ受取先キー）を、受取先キーにする。
 * 試算の今の帰属に使い、受領済みの対象は受領した本人とする。
 */
function identityOf(userId: string | null, recipientKey: string): string {
  return userId === null ? recipientKey : recipientKeyOf({ type: "USER", userId });
}

/**
 * `substitutionInputQueries`の元評価と帰属ごとの行を、元評価ごとの寄与にまとめる。
 * 行は元評価の`(createdAt, id)`の順に並んでいる。
 */
export function sourceEvaluationsOf(
  rows: readonly {
    ledgerEntryId: string;
    createdAt: number;
    recipientKey: string;
    amounts: string;
  }[],
): StoredSubstitutionSourceEvaluation[] {
  const evaluations: StoredSubstitutionSourceEvaluation[] = [];
  for (const { ledgerEntryId, createdAt, recipientKey, amounts } of rows) {
    let evaluation = evaluations.at(-1);
    if (evaluation?.ledgerEntryId !== ledgerEntryId) {
      evaluation = { ledgerEntryId, createdAt, contributions: [] };
      evaluations.push(evaluation);
    }
    (evaluation.contributions as { recipientKey: string; ticks: bigint }[]).push({
      recipientKey,
      ticks: sumOfAmounts(amounts),
    });
  }
  return evaluations;
}

/**
 * 評価軸と評価対象月の組を、`Map`の鍵の文字列にする。
 */
function pairKeyOf({ evaluationCriterionId, evaluationMonth }: CriterionMonth): string {
  return JSON.stringify([evaluationCriterionId, evaluationMonth]);
}

/**
 * 組ごとの設定と全バージョンを、組の状態にする。
 */
function statesOf(
  pairs: readonly CriterionMonth[],
  settings: readonly (CriterionMonth & { version: number })[],
  versions: readonly (CriterionMonth &
    Omit<MonthlyEvaluationSettingVersion, keyof CriterionMonth>)[],
): MonthlyEvaluationSettingState[] {
  const states = new Map<string, MonthlyEvaluationSettingState>();
  for (const pair of pairs) {
    states.set(pairKeyOf(pair), { ...pair, version: null, versions: [] });
  }
  for (const setting of settings) states.get(pairKeyOf(setting))!.version = setting.version;
  for (const version of versions) {
    states.get(pairKeyOf(version))!.versions.push({
      ...version,
      evaluationMode: version.evaluationMode as MonthlyEvaluationMode,
    });
  }
  return [...states.values()];
}

/**
 * 提案の代用元から、各評価軸の同じ月の最新のバージョンの代用元を辿り、代用評価の辺を返す文。
 * 辿った評価軸の組は`UNION`で重ねないため、循環があっても止まる。
 */
function substitutionChainSql(sources: readonly CriterionMonth[]): SQL {
  const seeds = JSON.stringify(
    sources.map(({ evaluationCriterionId, evaluationMonth }) => [
      evaluationCriterionId,
      evaluationMonth,
    ]),
  );
  const latestSourceOf = (chain: string) =>
    sql.raw(
      `(SELECT v.source_evaluation_criterion_id FROM monthly_evaluation_setting_version AS v WHERE v.target_evaluation_criterion_id = ${chain}.criterion_id AND v.evaluation_month = ${chain}.evaluation_month ORDER BY v.effective_at DESC LIMIT 1)`,
    );
  return sql`WITH RECURSIVE chain(criterion_id, evaluation_month) AS (
    SELECT value ->> 0, value ->> 1 FROM json_each(${seeds})
    UNION
    SELECT ${latestSourceOf("chain")}, chain.evaluation_month FROM chain WHERE chain.criterion_id IS NOT NULL
  )
  SELECT criterion_id, evaluation_month, source_id FROM (
    SELECT edge.criterion_id, edge.evaluation_month, ${latestSourceOf("edge")} AS source_id
    FROM chain AS edge WHERE edge.criterion_id IS NOT NULL
  ) WHERE source_id IS NOT NULL`;
}

/**
 * 列の値が、JSONの配列のどれかに一致する条件。
 */
function inJsonArray(column: AnySQLiteColumn, values: readonly string[]): SQL {
  return sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
}

/**
 * 評価軸と評価対象月の列の組が、組の一覧のどれかに一致する条件。
 */
function inJsonPairs(
  criterionColumn: AnySQLiteColumn,
  monthColumn: AnySQLiteColumn,
  pairs: readonly CriterionMonth[],
): SQL {
  const json = JSON.stringify(
    pairs.map(({ evaluationCriterionId, evaluationMonth }) => [
      evaluationCriterionId,
      evaluationMonth,
    ]),
  );
  return sql`(${criterionColumn}, ${monthColumn}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${json}))`;
}

/**
 * `json_group_array`で配列にした金額を、ticksで合計する。
 */
function sumOfAmounts(amounts: string): bigint {
  return (JSON.parse(amounts) as string[]).reduce((sum, amount) => sum + toTicks(amount), 0n);
}
