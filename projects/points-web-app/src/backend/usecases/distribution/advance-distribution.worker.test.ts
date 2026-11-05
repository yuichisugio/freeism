import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { CountingD1Database, d1CallBudgetOf } from "../../infrastructure/db/counting-d1-database";
import { D1DistributionRepository } from "../../infrastructure/db/repositories/d1-distribution-repository";
import { startLedgerFollowUpQueries } from "../../infrastructure/db/repositories/d1-ledger-follow-up-queries";
import { D1PointPackageRepository } from "../../infrastructure/db/repositories/d1-point-package-repository";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import {
  insertCorrectionTrigger,
  insertLedgerEntry,
  insertPointAccount,
} from "../../test/support/point-ledger";
import { insertPointPackage } from "../../test/support/point-packages";
import { insertUser } from "../../test/support/user-rows";
import type { LogEntry } from "../ports/log-writer";
import { advanceDistribution } from "./advance-distribution";

const REFERENCE_AT = Date.UTC(2026, 8, 1, 9, 0, 0, 125);
const NOW = REFERENCE_AT + 60_000;
const MONTH = "2026-09";
const DAY_MS = 86_400_000;

let actorId: string;

/**
 * エンジンが書いた構造化ログ。
 */
let logEntries: LogEntry[];

beforeEach(async () => {
  actorId = await insertUser();
  logEntries = [];
});

/**
 * 元取引の行・本人設定・パッケージ・評価軸・冪等性の結果をD1へ直接入れ、分配のエンジンが確定した行を確かめる。
 * 時刻はUTCの2026年9月1日とし、元取引の基準時刻を`REFERENCE_AT`、エンジンを動かす時刻を`NOW`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配再分配訂正の共通ルール
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
describe("分配のエンジン", () => {
  it.each([
    ["OWN_SHARE", "70", true],
    ["ADDITIONAL_ISSUANCE", "100", false],
  ] as const)(
    "仕様の例で宛先BへY18（受領待ち）、CさんへY12を配り、%sではAさんのY残高を%sにする",
    async (mode, balanceOfA, debits) => {
      const x = await insertCriterion();
      const y = await insertCriterion(mode);
      const [a, c] = [await insertUser(), await insertUser()];
      const urlsOfB = ["https://b.example/profile"];
      await insertDestinationEvaluation({ criterionId: x, urls: urlsOfB, amount: "100" });
      await insertDestinationEvaluation({ criterionId: x, urls: urlsOfB, amount: "-40" });
      await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
      await registerSetting(a, "30", [await insertAxesPackage([x])]);
      const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

      const { completion } = await advance(originId);

      expect(completion).toBe("COMPLETED");
      const keyOfB = recipientKeyOf({ type: "URL", profileUrls: urlsOfB });
      expect(await distributionRowsOf(originId)).toEqual([
        {
          entry_type: "DISTRIBUTION_CREDIT",
          recipient_key: keyOfB,
          user_id: null,
          received_at: null,
          delta_amount: "18",
          affects_evaluation_total: 1,
          recipient_type: "URL",
          recipient_profile_urls: JSON.stringify(urlsOfB),
          parent_ledger_entry_id: originId,
          evaluation_month: MONTH,
          created_at: NOW,
        },
        {
          entry_type: "DISTRIBUTION_CREDIT",
          recipient_key: `USER:${c}`,
          user_id: c,
          received_at: NOW,
          delta_amount: "12",
          affects_evaluation_total: 1,
          recipient_type: null,
          recipient_profile_urls: null,
          parent_ledger_entry_id: originId,
          evaluation_month: MONTH,
          created_at: NOW,
        },
        ...(debits
          ? [
              {
                entry_type: "DISTRIBUTION_DEBIT",
                recipient_key: `USER:${a}`,
                user_id: a,
                received_at: NOW,
                delta_amount: "-30",
                affects_evaluation_total: 0,
                recipient_type: null,
                recipient_profile_urls: null,
                parent_ledger_entry_id: originId,
                evaluation_month: MONTH,
                created_at: NOW,
              },
            ]
          : []),
      ]);
      expect(await accountOf(a, y)).toEqual({ balance: balanceOfA, evaluation_total: "100" });
      expect(await accountOf(c, y)).toEqual({ balance: "12", evaluation_total: "12" });
    },
  );

  it("全段階を確定した回で続きの行を消し、同じ結果に残る続きがなくなったら冪等性の結果を完了にする", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [a, b, c] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    const first = await insertUserEvaluation({
      userId: a,
      criterionId: y,
      amount: "100",
      createdAt: REFERENCE_AT,
    });
    const second = await insertUserEvaluation({
      userId: b,
      criterionId: y,
      amount: "10",
      createdAt: REFERENCE_AT,
    });
    await startFollowUps(a, [first, second]);

    expect(await idempotencyResultOf(a)).toEqual({
      result_body: JSON.stringify({ completion: "INCOMPLETE" }),
      follow_up_pending: 1,
      expires_at: null,
    });
    expect(await followUpOf(first)).toEqual({
      evaluation_criterion_id: y,
      affects_evaluation_total: 1,
      reference_at: REFERENCE_AT,
    });

    expect((await advance(first)).completion).toBe("COMPLETED");
    expect(await followUpOf(first)).toBeNull();
    expect(await idempotencyResultOf(a)).toEqual(
      expect.objectContaining({ follow_up_pending: 1, expires_at: null }),
    );

    expect((await advance(second)).completion).toBe("COMPLETED");
    expect(await followUpOf(second)).toBeNull();
    expect(await idempotencyResultOf(a)).toEqual({
      result_body: JSON.stringify({ completion: "COMPLETED" }),
      follow_up_pending: 0,
      expires_at: NOW + DAY_MS,
    });
  });

  it("完了した元取引をもう一度進めても、行を増やさずに完了を返す", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [a, c] = [await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });
    await advance(originId);
    const rows = await distributionRowsOf(originId);

    const { completion, callCount } = await advance(originId);

    expect(completion).toBe("COMPLETED");
    expect(callCount).toBe(1);
    expect(await distributionRowsOf(originId)).toEqual(rows);
    expect(await accountOf(a, y)).toEqual({ balance: "70", evaluation_total: "100" });
  });

  it("1,001人への分配は2回に分けて引き落としを1回目に入れ、2回目だけ失敗しても1回目を残して、再実行で重ねずに完了する", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const a = await insertUser();
    const recipients = await insertUsersWithEvaluation(x, 1_001);
    await registerSetting(a, "100", [await insertAxesPackage([x])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "2002" });
    // 受取先キーの順で最後の受取人は2回目の確定に入るため、1回目の確定の後はその口座を別の要求が更新し続けたことにする。
    const last = recipients.at(-1)!;
    const conflicting = new BatchHookedD1Database(env.DB, async () => {
      if ((await distributionRowsOf(originId)).length === 0) return;
      await env.DB.prepare(
        `INSERT INTO point_account (user_id, evaluation_criterion_id, balance, evaluation_total, version, created_at, updated_at)
        VALUES (?, ?, '0', '0', 1, 0, 0)
        ON CONFLICT DO UPDATE SET version = version + 1`,
      )
        .bind(last, y)
        .run();
    });

    expect((await advance(originId, { db: conflicting })).completion).toBe("INCOMPLETE");

    const firstRows = await distributionRowsOf(originId);
    expect(firstRows.filter((row) => row.entry_type === "DISTRIBUTION_DEBIT")).toEqual([
      expect.objectContaining({ recipient_key: `USER:${a}`, delta_amount: "-2002" }),
    ]);
    const firstCredits = firstRows.filter((row) => row.entry_type === "DISTRIBUTION_CREDIT");
    expect(firstCredits).toHaveLength(1_000);
    expect(firstCredits.map((row) => row.user_id)).not.toContain(last);
    expect(await followUpOf(originId)).not.toBeNull();

    expect((await advance(originId)).completion).toBe("COMPLETED");

    const rows = await distributionRowsOf(originId);
    expect(rows).toHaveLength(1_002);
    const credits = rows.filter((row) => row.entry_type === "DISTRIBUTION_CREDIT");
    expect(new Set(credits.map((row) => row.user_id))).toEqual(new Set(recipients));
    expect(credits.every((row) => row.delta_amount === "2")).toBe(true);
    expect(await accountOf(a, y)).toEqual({ balance: "0", evaluation_total: "2002" });
    expect(await accountOf(last, y)).toEqual({ balance: "2", evaluation_total: "2" });
  });

  it("1,001人への分配を、1回のWorker実行のD1の呼び出しの上限の中で完了する", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const a = await insertUser();
    await insertUsersWithEvaluation(x, 1_001);
    await registerSetting(a, "100", [await insertAxesPackage([x])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "2002" });

    const { completion, callCount } = await advance(originId);

    expect(completion).toBe("COMPLETED");
    expect(callCount).toBeLessThanOrEqual(40);
    expect(await distributionRowsOf(originId)).toHaveLength(1_002);
  });

  it("適用開始時刻が基準時刻と同じバージョンを使い、基準時刻より後のバージョンを使わない", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const z = await insertCriterion();
    const [a, b, c] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: b, criterionId: x, amount: "1" });
    await insertUserEvaluation({ userId: c, criterionId: y, amount: "1" });
    // QだけをX50％・Y50％からX20％・Y80％へ変え、本人設定とPは変えない。
    const q = await insertPointPackage(actorId, [
      { effectiveAt: REFERENCE_AT, components: axes([x, 1], [y, 1]) },
      { effectiveAt: REFERENCE_AT + 1, components: axes([x, 1], [y, 4]) },
    ]);
    const p = await insertPointPackage(actorId, [
      { effectiveAt: 0, components: [{ type: "PACKAGE", id: q, weight: 1 }] },
    ]);
    await insertAutoDistributionSetting({
      userId: a,
      distributionValue: "10",
      targets: [{ pointPackageId: p, weight: 1 }],
      effectiveAt: 0,
    });
    await insertAutoDistributionSetting({
      userId: a,
      distributionValue: "50",
      targets: [{ pointPackageId: p, weight: 1 }],
      effectiveAt: REFERENCE_AT,
    });
    await insertAutoDistributionSetting({
      userId: a,
      distributionValue: "90",
      targets: [{ pointPackageId: p, weight: 1 }],
      effectiveAt: REFERENCE_AT + 1,
    });
    const { originId } = await startOrigin({ userId: a, criterionId: z, amount: "20" });

    expect((await advance(originId)).completion).toBe("COMPLETED");

    expect(amountsOf(await distributionRowsOf(originId))).toEqual({
      [`DISTRIBUTION_CREDIT USER:${b}`]: "5",
      [`DISTRIBUTION_CREDIT USER:${c}`]: "5",
      [`DISTRIBUTION_DEBIT USER:${a}`]: "-10",
    });
  });

  it("元取引の位置で重みを決め、位置より前の宛先の評価は後から受領されても宛先として数え、位置より後の評価は数えない", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [a, d, e, f] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    const urlsOfD = ["https://d.example"];
    await insertDestinationEvaluation({
      criterionId: x,
      urls: urlsOfD,
      amount: "1",
      receivedBy: { userId: d, receivedAt: REFERENCE_AT + 1_000 },
    });
    await insertDestinationEvaluation({
      criterionId: x,
      urls: ["https://e.example"],
      amount: "1",
      receivedBy: { userId: e, receivedAt: REFERENCE_AT - 1_000 },
    });
    await insertUserEvaluation({
      userId: f,
      criterionId: x,
      amount: "5",
      createdAt: REFERENCE_AT + 500,
    });
    // Fの評価を数えると、分配枠2を3人に配れず不成立になる。
    await registerSetting(a, "2", [await insertAxesPackage([x])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    expect((await advance(originId)).completion).toBe("COMPLETED");

    expect(amountsOf(await distributionRowsOf(originId))).toEqual({
      [`DISTRIBUTION_CREDIT ${recipientKeyOf({ type: "URL", profileUrls: urlsOfD })}`]: "1",
      [`DISTRIBUTION_CREDIT USER:${e}`]: "1",
      [`DISTRIBUTION_DEBIT USER:${a}`]: "-2",
    });
  });

  it.each([
    [
      "元取引の位置より前なら、確定日時が位置より後でも重みに数える",
      REFERENCE_AT - 500,
      "20",
      "10",
    ],
    ["元取引の位置より後なら、重みに数えない", REFERENCE_AT + 200, "15", "15"],
  ])(
    "位置が前の元取引への訂正の行は、契機の位置が%s",
    async (_, triggerReferenceAt, creditOfC, creditOfD) => {
      const x = await insertCriterion();
      const y = await insertCriterion();
      const [a, c, d] = [await insertUser(), await insertUser(), await insertUser()];
      const evaluationOfC = await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
      await insertUserEvaluation({ userId: d, criterionId: x, amount: "40" });
      await insertCorrectionRow({
        criterionId: x,
        target: evaluationOfC,
        triggerReferenceAt,
        amount: "40",
        createdAt: REFERENCE_AT + 500,
        userId: c,
        recipientKey: `USER:${c}`,
      });
      await registerSetting(a, "30", [await insertAxesPackage([x])]);
      const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

      expect((await advance(originId)).completion).toBe("COMPLETED");

      expect(amountsOf(await distributionRowsOf(originId))).toEqual({
        [`DISTRIBUTION_CREDIT USER:${c}`]: creditOfC,
        [`DISTRIBUTION_CREDIT USER:${d}`]: creditOfD,
        [`DISTRIBUTION_DEBIT USER:${a}`]: "-30",
      });
    },
  );

  it("位置より後に本人が受領した宛先の評価は、契機の位置が元取引の位置より後の訂正の額を除いて宛先へ戻す", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [a, g, h] = [await insertUser(), await insertUser(), await insertUser()];
    const urlsOfG = ["https://g.example"];
    const keyOfG = recipientKeyOf({ type: "URL", profileUrls: urlsOfG });
    const evaluationOfG = await insertDestinationEvaluation({
      criterionId: x,
      urls: urlsOfG,
      amount: "10",
      receivedBy: { userId: g, receivedAt: REFERENCE_AT + 1_000 },
    });
    await insertCorrectionRow({
      criterionId: x,
      target: evaluationOfG,
      triggerReferenceAt: REFERENCE_AT + 200,
      amount: "30",
      createdAt: REFERENCE_AT + 1_500,
      userId: g,
      recipientKey: keyOfG,
    });
    await insertUserEvaluation({ userId: h, criterionId: x, amount: "10" });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    expect((await advance(originId)).completion).toBe("COMPLETED");

    expect(amountsOf(await distributionRowsOf(originId))).toEqual({
      [`DISTRIBUTION_CREDIT ${keyOfG}`]: "15",
      [`DISTRIBUTION_CREDIT USER:${h}`]: "15",
      [`DISTRIBUTION_DEBIT USER:${a}`]: "-30",
    });
  });

  it("分配で読んだ計算元の軸を、重みが0で除いた軸も含めて元取引の位置の時刻で記録し、再開でも重ねない", async () => {
    const x = await insertCriterion();
    const w = await insertCriterion();
    const empty = await insertCriterion();
    const y = await insertCriterion();
    const [a, b, c] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: b, criterionId: x, amount: "1" });
    await insertUserEvaluation({ userId: c, criterionId: w, amount: "1" });
    await registerSetting(a, "50", [await insertAxesPackage([x, empty])]);
    await registerSetting(b, "50", [await insertAxesPackage([w])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    // 深さ0を確定した後、深さ1の読み出しの前で止める。
    expect((await advance(originId, { limit: 8 })).completion).toBe("INCOMPLETE");
    expect(await originAxesOf(originId)).toEqual(
      [x, empty].toSorted().map((id) => axisRow(id, REFERENCE_AT)),
    );

    expect((await advance(originId)).completion).toBe("COMPLETED");
    expect(await originAxesOf(originId)).toEqual(
      [x, empty, w].toSorted().map((id) => axisRow(id, REFERENCE_AT)),
    );
  });

  it("行を書かずに終わる分配も、読んだ計算元の軸を完了の回で記録する", async () => {
    const empty = await insertCriterion();
    const y = await insertCriterion();
    const a = await insertUser();
    await registerSetting(a, "50", [await insertAxesPackage([empty])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    expect((await advance(originId)).completion).toBe("COMPLETED");

    expect(await distributionRowsOf(originId)).toEqual([]);
    expect(await originAxesOf(originId)).toEqual([axisRow(empty, REFERENCE_AT)]);
  });

  it.each([
    ["今の深さの計算元の軸を配るなら、その深さで止めて未完了を返す", true],
    ["別の軸を配るなら、待たずに進める", false],
  ])("位置が前の未完了の元取引が%s", async (_, sameCriterion) => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const other = await insertCriterion();
    const [a, c, d] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    await startOrigin({
      userId: d,
      criterionId: sameCriterion ? x : other,
      amount: "10",
      createdAt: REFERENCE_AT - 1,
    });
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    const { completion } = await advance(originId);

    expect(completion).toBe(sameCriterion ? "INCOMPLETE" : "COMPLETED");
    expect(await distributionRowsOf(originId)).toHaveLength(sameCriterion ? 0 : 2);
    expect(await followUpOf(originId)).toEqual(sameCriterion ? expect.anything() : null);
  });

  it.each([
    ["閉包が未計算なら、止めて未完了を返す", null, true],
    ["閉包が今の深さの計算元の軸を含むなら、止めて未完了を返す", "SAME", true],
    ["閉包が別の軸だけなら、待たずに進める", "OTHER", false],
  ] as const)("位置が前で段階1が未完了の訂正の契機の%s", async (_, closure, waits) => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const other = await insertCriterion();
    const [a, c] = [await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    const triggerId = await insertCorrectionTrigger({
      evaluationCriterionId: other,
      referenceAt: REFERENCE_AT - 1,
    });
    const closureAxis = closure === "SAME" ? x : other;
    await env.DB.prepare(
      "UPDATE correction_trigger SET corrections_completed_at = NULL, completed_at = NULL, closure = ? WHERE id = ?",
    )
      .bind(
        closure === null
          ? null
          : JSON.stringify([{ evaluationCriterionId: closureAxis, from: { at: 0, id: "" } }]),
        triggerId,
      )
      .run();
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    const { completion } = await advance(originId);
    // 後のテストの分配を待たせないよう、契機を完了にする。
    await env.DB.prepare("UPDATE correction_trigger SET completed_at = 0 WHERE id = ?")
      .bind(triggerId)
      .run();

    expect(completion).toBe(waits ? "INCOMPLETE" : "COMPLETED");
    expect(await distributionRowsOf(originId)).toHaveLength(waits ? 0 : 2);
  });

  it("D1の呼び出しが上限に届きそうなら確定済みの段階までで未完了を返し、続けて呼ぶと残りを確定して完了する", async () => {
    const x = await insertCriterion();
    const w = await insertCriterion();
    const y = await insertCriterion();
    const [a, b, c] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: b, criterionId: x, amount: "1" });
    await insertUserEvaluation({ userId: c, criterionId: w, amount: "1" });
    await registerSetting(a, "50", [await insertAxesPackage([x])]);
    await registerSetting(b, "50", [await insertAxesPackage([w])]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    // 元取引と深さ0の読み出し・深さ0の確定はできるが、深さ1の読み出しと確定はできない上限にする。
    const stopped = await advance(originId, { limit: 8 });

    expect(stopped.completion).toBe("INCOMPLETE");
    expect(stopped.callCount).toBeLessThanOrEqual(8);
    expect(amountsOf(await distributionRowsOf(originId))).toEqual({
      [`DISTRIBUTION_CREDIT USER:${b}`]: "50",
      [`DISTRIBUTION_DEBIT USER:${a}`]: "-50",
    });
    expect(await followUpOf(originId)).not.toBeNull();

    expect((await advance(originId)).completion).toBe("COMPLETED");
    expect(amountsOf(await distributionRowsOf(originId))).toEqual({
      [`DISTRIBUTION_CREDIT USER:${b}`]: "50",
      [`DISTRIBUTION_CREDIT USER:${c}`]: "25",
      [`DISTRIBUTION_DEBIT USER:${a}`]: "-50",
      [`DISTRIBUTION_DEBIT USER:${b}`]: "-25",
    });
    expect(await accountOf(b, y)).toEqual({ balance: "25", evaluation_total: "50" });
  });

  it("配る軸を計算元にした再分配では、この元取引の前の段階の受取を重みに足し、同じ経路で減って戻った人は続けて再分配する", async () => {
    const expected = [
      "DISTRIBUTION_CREDIT A 16",
      "DISTRIBUTION_CREDIT B 3",
      "DISTRIBUTION_CREDIT B 50",
      "DISTRIBUTION_DEBIT A -3",
      "DISTRIBUTION_DEBIT A -50",
      "DISTRIBUTION_DEBIT B -16",
      "DISTRIBUTION_NOT_ESTABLISHED B -1",
    ];
    // 1回で進めた結果と、予算で止めながら進めた結果を、同じ設定の別の元取引で比べる。
    // 止める方は、深さ0だけを確定する予算で止め、再開で残りを確定する予算で続ける。
    for (const limits of [[40], [7, 9]]) {
      const y = await insertCriterion();
      const [a, b] = [await insertUser(), await insertUser()];
      await insertUserEvaluation({ userId: b, criterionId: y, amount: "10" });
      const p = await insertAxesPackage([y]);
      await registerSetting(a, "50", [p]);
      await registerSetting(b, "50", [p]);
      const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

      const completions = [];
      for (let call = 0; call < 5 && completions.at(-1) !== "COMPLETED"; call += 1) {
        const limit = limits[call] ?? limits.at(-1)!;
        const { completion, callCount } = await advance(originId, { limit });
        expect(callCount).toBeLessThanOrEqual(limit);
        completions.push(completion);
      }

      expect(completions).toEqual(
        limits.length === 1 ? ["COMPLETED"] : ["INCOMPLETE", "COMPLETED"],
      );
      const names = new Map([
        [`USER:${a}`, "A"],
        [`USER:${b}`, "B"],
      ]);
      expect(
        (await distributionRowsOf(originId))
          .map((row) => `${row.entry_type} ${names.get(row.recipient_key)} ${row.delta_amount}`)
          .toSorted(),
      ).toEqual(expected);
      expect(await accountOf(a, y)).toEqual({ balance: "63", evaluation_total: "116" });
      expect(await accountOf(b, y)).toEqual({ balance: "46", evaluation_total: "63" });
    }
  });

  it("譲渡が起点の分配は、受取人への加算の行から配り、行の対象月を基準時刻のUTCの年月にし、累計評価額へ反映しない", async () => {
    const transferredAt = Date.UTC(2026, 7, 31, 23, 59, 59, 999);
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [sender, a, c] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({
      userId: c,
      criterionId: x,
      amount: "40",
      createdAt: transferredAt - 1_000,
    });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    const transfer = {
      evaluationCriterionId: y,
      affectsEvaluationTotal: false,
      evaluationMonth: null,
    };
    const debitId = await insertLedgerEntry({
      ...transfer,
      entryType: "TRANSFER_DEBIT",
      deltaAmount: "-100",
      createdAt: transferredAt,
      userId: sender,
      receivedAt: transferredAt,
    });
    const creditId = await insertLedgerEntry({
      ...transfer,
      entryType: "TRANSFER_CREDIT",
      deltaAmount: "100",
      createdAt: transferredAt,
      originLedgerEntryId: debitId,
      userId: a,
      receivedAt: transferredAt,
    });
    await insertPointAccount({ userId: a, evaluationCriterionId: y, balance: "100" });
    await startFollowUps(sender, [debitId], transferredAt);

    expect((await advance(debitId)).completion).toBe("COMPLETED");

    expect(
      (await distributionRowsOf(debitId)).map((row) => ({
        entry_type: row.entry_type,
        user_id: row.user_id,
        delta_amount: row.delta_amount,
        affects_evaluation_total: row.affects_evaluation_total,
        parent_ledger_entry_id: row.parent_ledger_entry_id,
        evaluation_month: row.evaluation_month,
      })),
    ).toEqual([
      {
        entry_type: "DISTRIBUTION_CREDIT",
        user_id: c,
        delta_amount: "30",
        affects_evaluation_total: 0,
        parent_ledger_entry_id: creditId,
        evaluation_month: "2026-08",
      },
      {
        entry_type: "DISTRIBUTION_DEBIT",
        user_id: a,
        delta_amount: "-30",
        affects_evaluation_total: 0,
        parent_ledger_entry_id: creditId,
        evaluation_month: "2026-08",
      },
    ]);
    expect(await accountOf(a, y)).toEqual({ balance: "70", evaluation_total: "0" });
    expect(await accountOf(c, y)).toEqual({ balance: "30", evaluation_total: "0" });
  });

  it.each([
    ["不成立に変わっても、不成立の行で重ねて引き落とさない", "100000"],
    ["受取先が増えても、確定済みの引き落としを超えて受取を足さない", "1001"],
  ])(
    "1,001人への分配を分けて確定する間に、位置が前の評価が後から確定して重みが変わり、%s",
    async (_, addedAmount) => {
      const x = await insertCriterion();
      const y = await insertCriterion();
      const a = await insertUser();
      await insertUsersWithEvaluation(x, 1_001);
      await registerSetting(a, "100", [await insertAxesPackage([x])]);
      const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "2002" });
      // 1回目の確定の後に、2回目の確定の呼び出しが残らない上限にする。
      expect((await advance(originId, { limit: 8 })).completion).toBe("INCOMPLETE");
      const firstRows = await distributionRowsOf(originId);
      expect(firstRows).toHaveLength(1_001);
      await insertUserEvaluation({
        userId: await insertUser(),
        criterionId: x,
        amount: addedAmount,
      });

      expect((await advance(originId)).completion).toBe("INCOMPLETE");

      expect(await distributionRowsOf(originId)).toEqual(firstRows);
      expect(await accountOf(a, y)).toEqual({ balance: "0", evaluation_total: "2002" });
      expect(await followUpOf(originId)).not.toBeNull();
      expect(logEntries).toEqual([RESUME_MISMATCH_LOG]);
    },
  );

  it("位置が前の未完了の元取引を待って止めた後の再開で重みが変わったら、確定済みの受取の額が食い違うため、何も確定せずに止める", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const z = await insertCriterion();
    const [a, c, d] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
    await registerSetting(a, "30", [await insertAxesPackage([x])]);
    await registerSetting(c, "50", [await insertAxesPackage([z])]);
    const earlier = await startOrigin({
      userId: d,
      criterionId: z,
      amount: "10",
      createdAt: REFERENCE_AT - 1,
    });
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });
    // Cの再分配の深さで、Zを配る先の元取引を待って止める。
    expect((await advance(originId)).completion).toBe("INCOMPLETE");
    const firstRows = await distributionRowsOf(originId);
    expect(amountsOf(firstRows)).toEqual({
      [`DISTRIBUTION_CREDIT USER:${c}`]: "30",
      [`DISTRIBUTION_DEBIT USER:${a}`]: "-30",
    });
    // 待つ間に、位置が前のXの評価が後から確定し、先の元取引は完了した。
    await insertUserEvaluation({ userId: await insertUser(), criterionId: x, amount: "40" });
    await env.DB.prepare("DELETE FROM ledger_follow_up WHERE origin_ledger_entry_id = ?")
      .bind(earlier.originId)
      .run();

    expect((await advance(originId)).completion).toBe("INCOMPLETE");

    expect(await distributionRowsOf(originId)).toEqual(firstRows);
    expect(await accountOf(c, y)).toEqual({ balance: "30", evaluation_total: "30" });
    expect(logEntries).toEqual([RESUME_MISMATCH_LOG]);
  });

  it("パッケージの入れ子が深くても、読むたびに予算を確かめ、上限を超えずに未完了を返す", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [a, c] = [await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "1" });
    let pointPackageId = await insertAxesPackage([x]);
    for (let layer = 0; layer < 20; layer += 1) {
      pointPackageId = await insertPointPackage(actorId, [
        { effectiveAt: 0, components: [{ type: "PACKAGE", id: pointPackageId, weight: 1 }] },
      ]);
    }
    await registerSetting(a, "30", [pointPackageId]);
    const { originId } = await startOrigin({ userId: a, criterionId: y, amount: "100" });

    const { completion, callCount } = await advance(originId);

    expect(completion).toBe("INCOMPLETE");
    expect(callCount).toBeLessThanOrEqual(40);
    expect(await distributionRowsOf(originId)).toHaveLength(0);
  });
});

// --------------------------------------------------

/**
 * 再開で計算し直した分配元が確定済みの行と食い違ったときの構造化ログ。
 */
const RESUME_MISMATCH_LOG = expect.objectContaining({
  level: "error",
  event: "FOLLOW_UP_FAILED",
  outcome: "FAILED",
  code: "DISTRIBUTION_RESUME_MISMATCH",
});

/**
 * 確定のbatchの前に、指定した処理を挟むD1。
 * 確定の間に別の要求が口座を更新した状態を作るために使う。
 */
class BatchHookedD1Database extends CountingD1Database {
  constructor(
    db: D1Database,
    private readonly beforeBatch: () => Promise<void>,
  ) {
    super(db);
  }

  override async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    await this.beforeBatch();
    return super.batch<T>(statements);
  }
}

/**
 * 元取引の分配を、呼び出しを数えるD1で1回のWorker実行の分だけ進める。
 * `limit`は、そのWorker実行のD1の呼び出しの上限とする。
 */
async function advance(
  originLedgerEntryId: string,
  {
    limit = 40,
    db = new CountingD1Database(env.DB),
  }: { limit?: number; db?: CountingD1Database } = {},
) {
  const database = drizzle(db);
  const completion = await advanceDistribution(
    {
      distributions: new D1DistributionRepository(database),
      pointPackages: new D1PointPackageRepository(database),
      logWriter: { write: (entry) => logEntries.push(entry), audit: () => {} },
      logContext: { environment: "local" },
    },
    { originLedgerEntryId },
    d1CallBudgetOf(db, limit),
    NOW,
  );
  return { completion, callCount: db.callCount };
}

/**
 * 最小単位を指定した評価軸を入れ、そのIDを返す。
 */
function insertCriterion(
  autoDistributionMode: "OWN_SHARE" | "ADDITIONAL_ISSUANCE" = "OWN_SHARE",
): Promise<string> {
  return insertEvaluationCriterion({ updatedByUserId: actorId, autoDistributionMode });
}

/**
 * 評価軸を割合で並べた構成要素を作る。
 */
function axes(...weights: [string, number][]) {
  return weights.map(([id, weight]) => ({ type: "AXIS" as const, id, weight }));
}

/**
 * 評価軸を割合1ずつで構成する、適用開始時刻0のパッケージを入れ、そのIDを返す。
 */
function insertAxesPackage(criterionIds: string[]): Promise<string> {
  return insertPointPackage(actorId, [
    { effectiveAt: 0, components: axes(...criterionIds.map((id): [string, number] => [id, 1])) },
  ]);
}

/**
 * 本人の、割合で配る自動分配の設定を、適用開始時刻0で入れる。
 */
function registerSetting(userId: string, percent: string, pointPackageIds: string[]) {
  return insertAutoDistributionSetting({
    userId,
    distributionValue: percent,
    targets: pointPackageIds.map((pointPackageId) => ({ pointPackageId, weight: 1 })),
    effectiveAt: 0,
  });
}

/**
 * 本人へ確定した直接評価の初回行と、その額の口座を入れ、行のIDを返す。
 * 確定日時は、指定しなければ基準時刻より前にする。
 */
async function insertUserEvaluation({
  userId,
  criterionId,
  amount,
  createdAt = REFERENCE_AT - 1_000,
}: {
  userId: string;
  criterionId: string;
  amount: string;
  createdAt?: number;
}): Promise<string> {
  const id = await insertLedgerEntry({
    evaluationCriterionId: criterionId,
    deltaAmount: amount,
    evaluationMonth: MONTH,
    createdAt,
    recipientKey: `USER:${userId}`,
    userId,
    receivedAt: createdAt,
  });
  await insertPointAccount({
    userId,
    evaluationCriterionId: criterionId,
    balance: amount,
    evaluationTotal: amount,
  });
  return id;
}

/**
 * URL候補の宛先への直接評価の初回行を、基準時刻より前の確定日時で入れ、行のIDを返す。
 * `receivedBy`を指定すると、その本人が受領した行にし、本人の口座も入れる。
 */
async function insertDestinationEvaluation({
  criterionId,
  urls,
  amount,
  receivedBy,
}: {
  criterionId: string;
  urls: string[];
  amount: string;
  receivedBy?: { userId: string; receivedAt: number };
}): Promise<string> {
  const id = await insertLedgerEntry({
    evaluationCriterionId: criterionId,
    deltaAmount: amount,
    evaluationMonth: MONTH,
    createdAt: REFERENCE_AT - 2_000,
    recipientKey: recipientKeyOf({ type: "URL", profileUrls: urls }),
    recipientType: "URL",
    recipientProfileUrls: urls,
    userId: receivedBy?.userId,
    receivedAt: receivedBy?.receivedAt,
  });
  if (receivedBy !== undefined) {
    await insertPointAccount({
      userId: receivedBy.userId,
      evaluationCriterionId: criterionId,
      balance: amount,
      evaluationTotal: amount,
    });
  }
  return id;
}

/**
 * 利用者を件数分まとめて入れ、それぞれに評価軸の累計評価額1の口座を入れる。
 * IDは受取先キーの順と入れた順がそろうよう、連番を0埋めにする。
 */
async function insertUsersWithEvaluation(criterionId: string, count: number): Promise<string[]> {
  const prefix = crypto.randomUUID();
  const sequence = `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})`;
  await env.DB.batch([
    env.DB.prepare(
      `${sequence} INSERT INTO user (id, name, email)
      SELECT ?1 || '-' || printf('%04d', i), '仮ユーザー', ?1 || '-' || i || '@users.points.invalid' FROM n`,
    ).bind(prefix),
    env.DB.prepare(
      `${sequence} INSERT INTO point_account (user_id, evaluation_criterion_id, balance, evaluation_total, version, created_at, updated_at)
      SELECT ?1 || '-' || printf('%04d', i), ?2, '1', '1', 1, 0, 0 FROM n`,
    ).bind(prefix, criterionId),
  ]);
  return Array.from({ length: count }, (_, index) => `${prefix}-${String(index).padStart(4, "0")}`);
}

/**
 * 本人への評価を元取引として入れ、操作本体の確定と同じく冪等性の結果と続きの行を登録する。
 */
async function startOrigin({
  userId,
  criterionId,
  amount,
  createdAt = REFERENCE_AT,
}: {
  userId: string;
  criterionId: string;
  amount: string;
  createdAt?: number;
}): Promise<{ originId: string }> {
  const originId = await insertUserEvaluation({ userId, criterionId, amount, createdAt });
  await startFollowUps(userId, [originId], createdAt);
  return { originId };
}

/**
 * 元取引の続きを、本人の1つの冪等性の結果にまとめて登録する。
 */
async function startFollowUps(
  userId: string,
  originLedgerEntryIds: [string, ...string[]],
  committedAt = REFERENCE_AT,
): Promise<void> {
  const db = drizzle(env.DB);
  const result = createIdempotencyResult({
    scope: {
      owner: { userId },
      operation: "DIRECT_EVALUATION_COMMIT",
      idempotencyKey: crypto.randomUUID(),
    },
    requestHash: "0".repeat(64),
    status: 201,
    resultId: originLedgerEntryIds[0],
    data: { completion: "INCOMPLETE" },
    committedAt,
    followUpPending: true,
    inputPending: false,
  });
  await db.batch(startLedgerFollowUpQueries(db, { result, originLedgerEntryIds }));
}

/**
 * 位置が前の元取引の評価の初回行への訂正の行を、指定した基準時刻の訂正の契機で入れ、本人の口座へ額を足す。
 * 確定日時は、契機の基準時刻より後にする。
 */
async function insertCorrectionRow({
  criterionId,
  target,
  triggerReferenceAt,
  amount,
  createdAt,
  userId,
  recipientKey,
}: {
  criterionId: string;
  target: string;
  triggerReferenceAt: number;
  amount: string;
  createdAt: number;
  userId: string;
  recipientKey: string;
}): Promise<void> {
  await insertLedgerEntry({
    evaluationCriterionId: criterionId,
    isCorrection: true,
    correctionTriggerId: await insertCorrectionTrigger({
      evaluationCriterionId: criterionId,
      referenceAt: triggerReferenceAt,
    }),
    deltaAmount: amount,
    evaluationMonth: MONTH,
    createdAt,
    originLedgerEntryId: target,
    targetLedgerEntryId: target,
    previousLedgerEntryId: target,
    recipientKey,
    userId,
  });
  await env.DB.prepare(
    `UPDATE point_account SET balance = balance + ?1, evaluation_total = evaluation_total + ?1
    WHERE user_id = ?2 AND evaluation_criterion_id = ?3`,
  )
    .bind(Number(amount), userId, criterionId)
    .run();
}

/**
 * 元取引が計算元に使った軸の行を、軸のIDの順にD1から読む。
 */
async function originAxesOf(originLedgerEntryId: string) {
  const { results } = await env.DB.prepare(
    `SELECT evaluation_criterion_id, kind, reference_at FROM ledger_origin_axis
    WHERE origin_ledger_entry_id = ? ORDER BY evaluation_criterion_id`,
  )
    .bind(originLedgerEntryId)
    .all();
  return results;
}

/**
 * 重みに使った軸の行の、期待する値。
 */
function axisRow(evaluationCriterionId: string, referenceAt: number) {
  return {
    evaluation_criterion_id: evaluationCriterionId,
    kind: "WEIGHT",
    reference_at: referenceAt,
  };
}

/**
 * 元取引の分配の行を、種別と受取先キーの順にD1から読む。
 */
async function distributionRowsOf(originLedgerEntryId: string) {
  const { results } = await env.DB.prepare(
    `SELECT entry_type, recipient_key, user_id, received_at, delta_amount, affects_evaluation_total,
      recipient_type, recipient_profile_urls, parent_ledger_entry_id, evaluation_month, created_at
    FROM point_ledger_entry
    WHERE origin_ledger_entry_id = ? AND entry_type LIKE 'DISTRIBUTION_%'
    ORDER BY entry_type, recipient_key`,
  )
    .bind(originLedgerEntryId)
    .all<{
      entry_type: string;
      recipient_key: string;
      user_id: string | null;
      received_at: number | null;
      delta_amount: string;
      affects_evaluation_total: number;
      recipient_type: string | null;
      recipient_profile_urls: string | null;
      parent_ledger_entry_id: string;
      evaluation_month: string | null;
      created_at: number;
    }>();
  return results;
}

/**
 * 分配の行の増減額を、`種別 受取先キー`ごとにまとめる。
 */
function amountsOf(
  rows: { entry_type: string; recipient_key: string; delta_amount: string }[],
): Record<string, string> {
  return Object.fromEntries(
    rows.map((row) => [`${row.entry_type} ${row.recipient_key}`, row.delta_amount]),
  );
}

/**
 * 本人と評価軸の口座の残高と累計評価額をD1から読む。
 */
function accountOf(userId: string, evaluationCriterionId: string) {
  return env.DB.prepare(
    "SELECT balance, evaluation_total FROM point_account WHERE user_id = ? AND evaluation_criterion_id = ?",
  )
    .bind(userId, evaluationCriterionId)
    .first();
}

/**
 * 本人の冪等性の結果の、続きに関わる列をD1から読む。
 */
function idempotencyResultOf(userId: string) {
  return env.DB.prepare(
    "SELECT result_body, follow_up_pending, expires_at FROM idempotency_result WHERE user_id = ?",
  )
    .bind(userId)
    .first();
}

/**
 * 元取引の続きの行をD1から読む。
 */
function followUpOf(originLedgerEntryId: string) {
  return env.DB.prepare(
    "SELECT evaluation_criterion_id, affects_evaluation_total, reference_at FROM ledger_follow_up WHERE origin_ledger_entry_id = ?",
  )
    .bind(originLedgerEntryId)
    .first();
}
