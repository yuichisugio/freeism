import type BigNumber from "bignumber.js";

import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type { MonthlyEvaluationMode } from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import type {
  MonthlyEvaluationRoot,
  SubstitutionSourceEvaluation,
} from "../../domain/substitution/monthly-evaluation-proposal";
import type { SubstitutionEdge } from "../../domain/substitution/substitution-cycle";

/**
 * 評価軸と評価対象月の組。
 */
export interface CriterionMonth {
  evaluationCriterionId: string;
  evaluationMonth: string;
}

/**
 * 月別設定の不変のバージョン。
 * `evaluationCriterionId`は付与先の評価軸とする。
 */
export interface MonthlyEvaluationSettingVersion extends CriterionMonth {
  id: string;
  evaluationMode: MonthlyEvaluationMode;
  sourceEvaluationCriterionId: string | null;
  coefficient: BigNumber | null;
  effectiveAt: number;
}

/**
 * 評価軸と評価対象月の組の、月別設定の現在の`version`と全バージョン。
 * 設定がない組は、`version`を`null`、`versions`を空とする。
 * `versions`は適用開始時刻の古い順とする。
 */
export interface MonthlyEvaluationSettingState extends CriterionMonth {
  version: number | null;
  versions: MonthlyEvaluationSettingVersion[];
}

/**
 * 代用元に指定された評価軸の、表示と選択の判定に使う情報。
 * `manageable`は、操作者がその軸の管理者か`appAdmin`かを表す。
 */
export interface SubstitutionSourceCriterion {
  id: string;
  name: string;
  isPublic: boolean;
  manageable: boolean;
}

/**
 * 未完了の訂正の契機の、月別設定のバージョンの付与先・代用元・評価対象月。
 */
export interface OpenMonthlyCorrectionTrigger extends CriterionMonth {
  sourceEvaluationCriterionId: string | null;
}

/**
 * 同じ操作者・`Idempotency-Key`で確定した月別設定のバージョンの、付与先・評価対象月と検証値。
 */
export interface RequestMonthlyEvaluationSettingVersion extends CriterionMonth {
  confirmationHash: string;
}

/**
 * 試算・確定の検証が読む、月別設定と代用関係の状態。
 * `states`は、付与先と評価対象月の各組と、提案の代用元の同じ月の組の状態とする。
 * `substitutionEdges`は、提案の代用元から辿れる、各評価軸の最新のバージョンが代用評価である辺とする。
 * `openTriggers`は、対象の月の未完了の契機とする。
 * `criteria`は、提案の代用元と、付与先の対象の月のバージョンが持つ代用元の評価軸とする。
 * `requestVersions`は、`Idempotency-Key`を渡した場合に、同じ操作者・キーで確定したバージョンとする。
 */
export interface MonthlyEvaluationSettingSnapshot {
  states: MonthlyEvaluationSettingState[];
  substitutionEdges: (SubstitutionEdge & { evaluationMonth: string })[];
  openTriggers: OpenMonthlyCorrectionTrigger[];
  criteria: SubstitutionSourceCriterion[];
  requestVersions: RequestMonthlyEvaluationSettingVersion[];
}

/**
 * 代用元の月で採用中の元評価の選び方。
 * 代用元の月が直接評価なら、登録日時が`adoptedAfter`より後の直接評価（`null`なら全部）とする。
 * 代用評価なら、その月の代用元`sourceEvaluationCriterionId`の元評価から作った組とする。
 */
export type SubstitutionSourceAdoption =
  | { evaluationMode: "DIRECT"; adoptedAfter: number | null }
  | { evaluationMode: "SUBSTITUTION"; sourceEvaluationCriterionId: string };

/**
 * 1つの代用元の月から、時点`at`までに登録した採用中の元評価を読む問い合わせ。
 */
export interface SubstitutionInputQuery extends CriterionMonth {
  at: number;
  adoption: SubstitutionSourceAdoption;
}

/**
 * 代用元の月で採用中の元評価1件。
 * 並べる順に使う登録日時を持つ。
 */
export interface StoredSubstitutionSourceEvaluation extends SubstitutionSourceEvaluation {
  createdAt: number;
}

/**
 * 月別設定の1か月の本体の確定。
 * `expectedVersion`が`null`なら設定を作り、それ以外は現在の`version`が一致する場合だけ1増やす。
 * `version.csvRowNumber`は、CSVの確定ではその行番号、フォームでは`null`とする。
 * `triggerId`があれば、その月の訂正の契機を作り、バージョンの適用開始時刻を契機の基準時刻とする。
 * `result`は確定後の冪等性の結果とし、最初の月（`start`）ではそのまま保存し、後の月では保存した結果を書き直す。
 */
export interface MonthlyEvaluationSettingMonthCommit extends CriterionMonth {
  expectedVersion: number | null;
  version: {
    id: string;
    evaluationMode: MonthlyEvaluationMode;
    sourceEvaluationCriterionId: string | null;
    coefficient: BigNumber | null;
    actorUserId: string;
    requestId: string;
    idempotencyKey: string;
    csvRowNumber: number | null;
    effectiveAt: number;
    confirmationHash: string;
  };
  triggerId: string | null;
  committedAt: number;
  result: IdempotencyResult;
  start: boolean;
}

/**
 * 1か月の本体の確定の結果。
 * `VERSION_CONFLICT`は設定の`version`が競合した場合、`IN_PROGRESS`はその月か、その月を代用元にする月に未完了の契機があった場合とする。
 * `POSITION_INVERTED`は、契機の位置より後の元取引か契機が先に確定していた場合とする。
 * `DUPLICATE`は、同じキーのバージョンか結果が先に確定していた場合とする。
 */
export type MonthlyEvaluationSettingCommitOutcome =
  | "COMMITTED"
  | "VERSION_CONFLICT"
  | "IN_PROGRESS"
  | "POSITION_INVERTED"
  | "DUPLICATE";

/**
 * 評価軸のプロフィールに出す、月別設定の1件。
 * 最新のバージョンの方式・代用元・係数を持つ。
 */
export interface MonthlyEvaluationSettingListRow {
  evaluationMonth: string;
  version: number;
  evaluationMode: MonthlyEvaluationMode;
  coefficient: BigNumber | null;
  source: Omit<SubstitutionSourceCriterion, "manageable"> | null;
}

/**
 * 月別設定・代用元の評価・契機の読み出しと、月別設定の確定の保存先。
 * 直接評価の月の方式の判定も、この保存先の状態から行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 */
export interface MonthlyEvaluationSettingRepository {
  /**
   * 評価軸と評価対象月の組ごとの、月別設定の状態を返す。
   */
  findStates(pairs: readonly CriterionMonth[]): Promise<MonthlyEvaluationSettingState[]>;

  /**
   * 付与先と評価対象月の各組の試算・確定の検証に使う状態を、1回の読み出しで返す。
   * 代用元の軸の`manageable`は、`actorUserId`で判定する。
   */
  findSnapshot(query: {
    targets: readonly CriterionMonth[];
    sources: readonly CriterionMonth[];
    actorUserId: string;
    idempotencyKey: string | null;
  }): Promise<MonthlyEvaluationSettingSnapshot>;

  /**
   * 付与先と評価対象月の各組の評価結果（根）と、代用元の月の採用中の元評価を、1回の読み出しで返す。
   * 根は`targets`の順に、元評価は問い合わせの順に、各問い合わせの中は`(createdAt, id)`の順に返す。
   */
  findMonthResults(query: {
    targets: readonly CriterionMonth[];
    inputs: readonly SubstitutionInputQuery[];
  }): Promise<{
    roots: MonthlyEvaluationRoot[][];
    inputs: StoredSubstitutionSourceEvaluation[][];
  }>;

  /**
   * 操作者が同じ`Idempotency-Key`で確定した月別設定のバージョンか、入力の行（元取引の初回行）があるかを返す。
   */
  hasRequestRows(actorUserId: string, idempotencyKey: string): Promise<boolean>;

  /**
   * 1か月の本体（設定・バージョン・契機）と冪等性の結果を1回のbatchで確定する。
   */
  commitMonth(
    commit: MonthlyEvaluationSettingMonthCommit,
  ): Promise<MonthlyEvaluationSettingCommitOutcome>;

  /**
   * 評価軸の月別設定を、評価対象月の新しい順に返す。
   */
  listSettings(query: {
    evaluationCriterionId: string;
    evaluationMonth: string | undefined;
    offset: number;
    limit: number;
  }): Promise<MonthlyEvaluationSettingListRow[]>;
}
