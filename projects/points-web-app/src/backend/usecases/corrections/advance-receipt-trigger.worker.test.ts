import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { CountingD1Database, d1CallBudgetOf } from "../../infrastructure/db/counting-d1-database";
import { D1CorrectionTriggerRepository } from "../../infrastructure/db/repositories/d1-correction-trigger-repository";
import {
  accountOf,
  advanceTriggerWithin,
  clearLogEntries,
  correctionRowsOf,
  creditsOf,
  currentTargetsOf,
  distributionDependenciesOf,
  registerEvaluation,
  registerSetting,
  triggerStateOf,
} from "../../test/support/corrections";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { closeOpenCorrectionTriggers, M2 } from "../../test/support/monthly-evaluation-settings";
import { claimForTest } from "../../test/support/receipts";
import { insertUser } from "../../test/support/user-rows";
import { continueCorrectionTriggersOfResult } from "./continue-correction-triggers";

beforeEach(async () => {
  // 掃き出しは全体の契機と続きを見るため、前のテストの契機と続きを残さない。
  await closeOpenCorrectionTriggers();
  await env.DB.prepare("DELETE FROM ledger_follow_up").run();
  clearLogEntries();
});

/**
 * 受領の契機（RECEIPT）の段階1で、受領した宛先を本人へまとめて、過去の分配を当時の条件で訂正することを確かめる。
 * 受領本体は、受領のAPIの代わりに`claimForTest`で受領本体のbatchと同じ行を書く。
 * 評価の確定日時は、例の時系列になるよう過去の時刻を指定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#帰属統合と訂正対象
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人への受領と再分配
 */
describe("受領の契機（仕様の例）", () => {
  it("Bの二つの宛先＋100・−100を受領すると、B15・C15をB0・C30へ訂正する", async () => {
    const { actor, axes, users } = await setUp(["X", "Y"], ["A", "B", "C"]);
    const { X, Y } = axes;
    const { A, B, C } = users;
    const [positive, negative] = [destination(), destination()];
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, actor, "100", positive);
    await evaluate(X, actor, "-100", negative);
    await evaluate(X, C, "100");
    const { id: origin } = await evaluate(Y, A, "100");
    expect(await creditsOf(origin)).toEqual(
      [`USER:${A}>${positive}=15`, `USER:${A}>USER:${C}=15`].toSorted(),
    );

    const receipt = await claimForTest({ userId: B, recipientKeys: [positive, negative] });
    // 受領本体は、受領した額をそのまま本人へ反映する。
    expect(await accountOf(B, Y)).toEqual({ balance: "15", evaluation_total: "15" });

    await advanceUntilCompleted(receipt.triggerId);

    expect(await currentTargetsOf(origin)).toEqual(
      [
        `DIRECT_EVALUATION ->USER:${A}=100`,
        `DISTRIBUTION_DEBIT USER:${A}>USER:${A}=-30`,
        `DISTRIBUTION_CREDIT USER:${A}>${positive}=0`,
        `DISTRIBUTION_CREDIT USER:${A}>USER:${C}=30`,
      ].toSorted(),
    );
    expect(await accountOf(B, Y)).toEqual({ balance: "0", evaluation_total: "0" });
    expect(await accountOf(C, Y)).toEqual({ balance: "30", evaluation_total: "30" });
    expect(await accountOf(B, X)).toEqual({ balance: "0", evaluation_total: "0" });
    expect(await triggerStateOf(receipt.triggerId)).toMatchObject({
      corrections_completed_at: expect.any(Number),
      completed_at: expect.any(Number),
    });
    expect(await followUpPendingOf(receipt.idempotencyResultId)).toBe(0);
  });

  it("10月19日の受領は、9月1日・9月10日の各元取引をその時点の設定で訂正し、合計でB−15・C＋15とする", async () => {
    const { actor, axes, users } = await setUp(["X", "Y"], ["A", "B", "C"]);
    const { X, Y } = axes;
    const { A, B, C } = users;
    const [negative, positive] = [destination(), destination()];
    const base = Date.now() - 600_000;
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, C, "100", undefined, base);
    await evaluate(X, actor, "-100", negative, base + 1);
    await evaluate(X, actor, "200", positive, base + 2);
    const { id: september1 } = await evaluate(Y, A, "100", undefined, base + 10);
    await registerSetting(actor, A, [X], { percent: "50", effectiveAt: base + 20 });
    const { id: september10 } = await evaluate(Y, A, "120", undefined, base + 30);
    expect([...(await creditsOf(september1)), ...(await creditsOf(september10))]).toEqual([
      ...[`USER:${A}>${positive}=20`, `USER:${A}>USER:${C}=10`].toSorted(),
      ...[`USER:${A}>${positive}=40`, `USER:${A}>USER:${C}=20`].toSorted(),
    ]);

    const receipt = await claimForTest({ userId: B, recipientKeys: [negative, positive] });
    await advanceUntilCompleted(receipt.triggerId);

    // 9月1日分はB−5・C＋5、9月10日分はB−10・C＋10となる。
    expect(await yCreditsOf(september1)).toEqual([`${positive}=15`, `USER:${C}=15`].toSorted());
    expect(await yCreditsOf(september10)).toEqual([`${positive}=30`, `USER:${C}=30`].toSorted());
    expect(await accountOf(B, Y)).toEqual({ balance: "45", evaluation_total: "45" });
    expect(await accountOf(C, Y)).toEqual({ balance: "45", evaluation_total: "45" });
    expect(await accountOf(A, Y)).toEqual({ balance: "130", evaluation_total: "220" });
  });

  it("受領で再分配が変わると、新結果全体との差額を書き、差額0のEの行も書く（B5・D10・C5・E10 → 0・0・20・10）", async () => {
    const { actor, axes, users } = await setUp(["X", "Y", "PB", "PC"], ["A", "B", "C", "D", "E"]);
    const { X, Y, PB, PC } = axes;
    const { A, B, C, D, E } = users;
    const negative = destination();
    const base = Date.now() - 600_000;
    // B・Cさんの再分配は、Xの評価を再分配しないよう、Xの評価の後に有効にする。
    await registerSetting(actor, A, [X], { fixedAmount: "30" });
    await registerSetting(actor, B, [PB], { fixedAmount: "10", effectiveAt: base + 10 });
    await registerSetting(actor, C, [PC], { fixedAmount: "10", effectiveAt: base + 10 });
    await evaluate(PB, D, "1", undefined, base);
    await evaluate(PC, E, "1", undefined, base + 1);
    await evaluate(X, B, "100", undefined, base + 2);
    await evaluate(X, actor, "-100", negative, base + 3);
    await evaluate(X, C, "100", undefined, base + 4);
    const { id: origin } = await evaluate(Y, A, "100", undefined, base + 20);
    expect(await yBalancesOf(Y, { B, D, C, E })).toEqual({ B: "5", D: "10", C: "5", E: "10" });

    const receipt = await claimForTest({ userId: B, recipientKeys: [negative] });
    await advanceUntilCompleted(receipt.triggerId);

    expect(await yBalancesOf(Y, { B, D, C, E })).toEqual({ B: "0", D: "0", C: "20", E: "10" });
    // 増えたCの15を再分配せず、新結果全体と比べるため、Eの差額は0になる。
    expect(await correctionRowsOf(receipt.triggerId)).toEqual(
      expect.arrayContaining([
        `DISTRIBUTION_CREDIT USER:${B}=-15`,
        `DISTRIBUTION_CREDIT USER:${D}=-10`,
        `DISTRIBUTION_CREDIT USER:${C}=15`,
        `DISTRIBUTION_CREDIT USER:${E}=0`,
      ]),
    );
    expect(await currentTargetsOf(origin)).toHaveLength(8);
  });

  it("受領待ちの分配の受取を受領すると、元取引の時点の本人設定（50％）で再分配する", async () => {
    const { actor, axes, users } = await setUp(["X", "Y", "PD"], ["A", "D", "E"]);
    const { X, Y, PD } = axes;
    const { A, D, E } = users;
    const pending = destination();
    const base = Date.now() - 600_000;
    await registerSetting(actor, A, [X], { fixedAmount: "10" });
    // Dさんの再分配はXの評価の後に50％で始め、9月1日の分配の後に20％へ変える。
    await registerSetting(actor, D, [PD], { percent: "50", effectiveAt: base + 2 });
    await registerSetting(actor, D, [PD], { percent: "20", effectiveAt: base + 4 });
    await evaluate(PD, E, "1", undefined, base);
    await evaluate(X, actor, "100", pending, base + 1);
    const { id: origin } = await evaluate(Y, A, "100", undefined, base + 3);
    expect(await creditsOf(origin)).toEqual([`USER:${A}>${pending}=10`]);

    const receipt = await claimForTest({ userId: D, recipientKeys: [pending] });
    await advanceUntilCompleted(receipt.triggerId);

    expect(await creditsOf(origin)).toEqual(
      [`USER:${A}>${pending}=10`, `${pending}>USER:${E}=5`].toSorted(),
    );
    expect(await accountOf(D, Y)).toEqual({ balance: "5", evaluation_total: "10" });
    expect(await accountOf(E, Y)).toEqual({ balance: "5", evaluation_total: "5" });
    // 受領した元評価は、元評価の時点に再分配の設定がないため再分配しない。
    expect(await accountOf(D, X)).toEqual({ balance: "100", evaluation_total: "100" });
  });
});

describe("受領の契機（文脈と同時実行）", () => {
  it("受領の契機は位置の順に進め、前の受領の訂正は後の受領の宛先を宛先のまま数える", async () => {
    const { actor, axes, users } = await setUp(["X", "Y"], ["A", "B", "C"]);
    const { X, Y } = axes;
    const { A, B, C } = users;
    const [first, second] = [destination(), destination()];
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, actor, "100", first);
    await evaluate(X, actor, "50", second);
    await evaluate(X, C, "100");
    const { id: origin } = await evaluate(Y, A, "100");
    expect(await yCreditsOf(origin)).toEqual(
      [`${first}=12`, `${second}=6`, `USER:${C}=12`].toSorted(),
    );
    const earlier = await claimForTest({ userId: B, recipientKeys: [first] });
    const later = await claimForTest({ userId: B, recipientKeys: [second] });

    // 後の受領は、前の受領の段階1が終わるまで訂正を始めない。
    expect(await advanceTriggerWithin(later.triggerId, 50)).toBe("INCOMPLETE");
    expect(await correctionRowsOf(later.triggerId)).toEqual([]);
    await advanceUntilCompleted(earlier.triggerId);
    // 前の受領の文脈では後の受領の宛先は別の宛先のままのため、結果は変わらない。
    expect(
      (await correctionRowsOf(earlier.triggerId)).filter((row) => !row.endsWith("=0")),
    ).toEqual([]);
    await advanceUntilCompleted(later.triggerId);

    // 後の受領で二つの宛先がBにまとまり、先に受領した対象に額を入れ、後に受領した対象を0にする。
    expect(await yCreditsOf(origin)).toEqual(
      [`${first}=18`, `${second}=0`, `USER:${C}=12`].toSorted(),
    );
    expect(await accountOf(B, Y)).toEqual({ balance: "18", evaluation_total: "18" });
  });

  it("訂正を読んだ後に差額を書く宛先が受領されたら確定せず、読み直して受領した本人へ差額を書く", async () => {
    const { actor, axes, users } = await setUp(["X", "Y"], ["A", "B", "C"]);
    const { X, Y } = axes;
    const { A, B, C } = users;
    const [first, second] = [destination(), destination()];
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, B, "-40");
    await evaluate(X, actor, "100", first);
    await evaluate(X, actor, "50", second);
    await evaluate(X, C, "100");
    const { id: origin } = await evaluate(Y, A, "100");
    expect(await yCreditsOf(origin)).toEqual(
      [`${first}=12`, `${second}=6`, `USER:${C}=12`].toSorted(),
    );
    const earlier = await claimForTest({ userId: B, recipientKeys: [first] });
    let later: Awaited<ReturnType<typeof claimForTest>> | undefined;
    // 前の受領が分配の元取引の訂正を確定する直前に、後の受領が二つ目の宛先を受領する。
    const db = claimingBeforeCommit(earlier.triggerId, async () => {
      later = await claimForTest({ userId: B, recipientKeys: [second] });
    });

    for (let attempt = 0; attempt < 5 && later === undefined; attempt += 1) {
      expect(await advanceTriggerWithin(earlier.triggerId, 50, db)).toBe("INCOMPLETE");
    }
    expect(later).toBeDefined();
    await advanceUntilCompleted(earlier.triggerId);
    // 前の受領の文脈では、Bは−40＋100の60、二つ目の宛先は50として9・7・14に直し、二つ目の宛先の差額は受領したBへ書く。
    expect(await yCreditsOf(origin)).toEqual(
      [`${first}=9`, `${second}=7`, `USER:${C}=14`].toSorted(),
    );
    const { results } = await env.DB.prepare(
      `SELECT user_id FROM point_ledger_entry WHERE correction_trigger_id = ? AND recipient_key = ?`,
    )
      .bind(earlier.triggerId, second)
      .all<{ user_id: string | null }>();
    expect(results).toEqual([{ user_id: B }]);
    await advanceUntilCompleted(later!.triggerId);

    // 最初からBだった場合（Bの評価合計110、C100）と同じB16・C14になり、口座は履歴の合計と一致する。
    expect(await yCreditsOf(origin)).toEqual(
      [`${first}=16`, `${second}=0`, `USER:${C}=14`].toSorted(),
    );
    expect(await accountOf(B, Y)).toEqual({ balance: "16", evaluation_total: "16" });
    expect(await accountOf(C, Y)).toEqual({ balance: "14", evaluation_total: "14" });
  });

  it("受領の続きは、受領を待たせているほかの要求の未完了の初回の分配も進めて完了する", async () => {
    const { actor, axes, users } = await setUp(["X", "Y", "Z"], ["A", "B", "C"]);
    const { X, Y, Z } = axes;
    const { A, B, C } = users;
    const pending = destination();
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, actor, "100", pending);
    await evaluate(Y, A, "100");
    // ほかの要求の、受領より位置が前の初回の分配が残る。
    await registerSetting(actor, C, [Z], { percent: "50" });
    await registerEvaluation({
      criterionId: Z,
      evaluationMonth: M2,
      userId: C,
      amount: "10",
      distributes: false,
    });
    const receipt = await claimForTest({ userId: B, recipientKeys: [pending] });

    expect(await continueReceipt(receipt.idempotencyResultId, false)).toBe("INCOMPLETE");
    expect(await continueReceipt(receipt.idempotencyResultId, true)).toBe("COMPLETED");
    expect(await triggerStateOf(receipt.triggerId)).toMatchObject({
      completed_at: expect.any(Number),
    });
    expect(await accountOf(B, Y)).toEqual({ balance: "30", evaluation_total: "30" });
  });
});

describe("受領の契機（最終額の一致）", () => {
  it("最初から本人として登録した場合と、宛先で登録して後で受領した場合で、全員の残高と累計評価額が一致する", async () => {
    const fromStart = await runScenario("USER");
    const claimedOnce = await runScenario("CLAIM_ONCE");
    const claimedTwice = await runScenario("CLAIM_TWICE");

    expect(claimedOnce).toEqual(fromStart);
    expect(claimedTwice).toEqual(fromStart);
    // 筋書きが再分配と負の評価を通っていることを、0でない額が多くあることで確かめる。
    expect(Object.values(fromStart).filter((amounts) => amounts !== "0/0").length).toBeGreaterThan(
      8,
    );
  });

  it("受領で後の分配の成否が変わる場合も、最初から本人とした場合と全員の残高と累計評価額が一致する", async () => {
    const fromStart = await runLaterDistributionScenario("USER");
    const claimed = await runLaterDistributionScenario("CLAIM");

    expect(claimed.amounts).toEqual(fromStart.amounts);
    // 受領の訂正で、Aさんの成立していたYの分配がすべて不成立に変わったことを確かめる。
    expect(
      claimed.correctionRows.filter(
        (row) => row.startsWith("DISTRIBUTION_NOT_ESTABLISHED ") && row.endsWith("=-2"),
      ),
    ).toHaveLength(20);
  });
});

// --------------------------------------------------

/**
 * 役割の名前ごとの評価軸と利用者を作る。
 * 端数の同順位を受取先キーの順で決めるため、利用者のIDは役割の名前の順に並ぶように割り当てる。
 */
async function setUp<Axis extends string, User extends string>(
  axisNames: Axis[],
  userNames: User[],
): Promise<{ actor: string; axes: Record<Axis, string>; users: Record<User, string> }> {
  const actor = await insertUser();
  const axes = {} as Record<Axis, string>;
  for (const name of axisNames) {
    axes[name] = await insertEvaluationCriterion({ updatedByUserId: actor });
  }
  const ids: string[] = [];
  for (const _ of userNames) ids.push(await insertUser());
  ids.sort();
  const users = {} as Record<User, string>;
  for (const [index, name] of userNames.entries()) users[name] = ids[index]!;
  return { actor, axes, users };
}

/**
 * テストごとに別の、本人が決まっていない宛先の受取先キーを作る。
 */
function destination(): string {
  return recipientKeyOf({
    type: "PROVIDER_ACCOUNT",
    provider: "github",
    providerAccountId: crypto.randomUUID(),
  });
}

/**
 * 軸`criterionId`の評価を、宛先`recipientKey`（省略すれば本人`userId`）へ登録して分配する。
 */
function evaluate(
  criterionId: string,
  userId: string,
  amount: string,
  recipientKey?: string,
  createdAt?: number,
) {
  return registerEvaluation({
    criterionId,
    evaluationMonth: M2,
    userId,
    recipientKey,
    amount,
    createdAt,
  });
}

/**
 * 契機を、完了するまで（最大10回）1回50回の呼び出しの上限で進める。
 */
async function advanceUntilCompleted(triggerId: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if ((await advanceTriggerWithin(triggerId, 50)) === "COMPLETED") return;
  }
  throw new Error("The trigger did not complete.");
}

/**
 * 受領の結果の契機と続きを、続きの処理で1回進める。
 */
function continueReceipt(idempotencyResultId: string, advancesEarlierWork: boolean) {
  const counting = new CountingD1Database(env.DB);
  return continueCorrectionTriggersOfResult(
    {
      dependencies: distributionDependenciesOf(counting),
      corrections: new D1CorrectionTriggerRepository(drizzle(counting)),
      clock: Date.now,
    },
    idempotencyResultId,
    d1CallBudgetOf(counting, 200),
    Date.now(),
    { advancesEarlierWork },
  );
}

/**
 * 元取引の分配の受取の対象ごとの今の額を、`受取先キー=額`の形で並べて読む。
 */
async function yCreditsOf(originLedgerEntryId: string): Promise<string[]> {
  return (await currentTargetsOf(originLedgerEntryId))
    .filter((target) => target.startsWith("DISTRIBUTION_CREDIT "))
    .map((target) => target.slice(target.indexOf(">") + 1));
}

/**
 * 役割ごとの、軸の残高を読む（口座がなければ0）。
 */
async function yBalancesOf(
  criterionId: string,
  users: Record<string, string>,
): Promise<Record<string, string>> {
  const balances: Record<string, string> = {};
  for (const [name, userId] of Object.entries(users)) {
    const account = (await accountOf(userId, criterionId)) as { balance: string } | null;
    balances[name] = account?.balance ?? "0";
  }
  return balances;
}

/**
 * 冪等性の結果の、続きが残るかの列を読む。
 */
function followUpPendingOf(idempotencyResultId: string) {
  return env.DB.prepare("SELECT follow_up_pending FROM idempotency_result WHERE id = ?")
    .bind(idempotencyResultId)
    .first<number>("follow_up_pending");
}

/**
 * D1を包み、契機の訂正の行が1件以上ある後に、ポイント増減履歴へ書くbatchを初めて送る直前に`claim`を1回だけ実行するD1を返す。
 * 契機が2つ目の元取引の訂正を読んだ後、確定する前に受領が割り込む同時実行を作る。
 */
function claimingBeforeCommit(triggerId: string, claim: () => Promise<void>): D1Database {
  const db = env.DB;
  let writesLedger = false;
  let claimed = false;
  return {
    prepare: (query) => {
      if (/^insert into "point_ledger_entry"/i.test(query)) writesLedger = true;
      return db.prepare(query);
    },
    batch: async (statements) => {
      if (writesLedger && !claimed) {
        const committed = await db
          .prepare(
            "SELECT count(*) AS count FROM point_ledger_entry WHERE correction_trigger_id = ?",
          )
          .bind(triggerId)
          .first<number>("count");
        if (committed! > 0) {
          claimed = true;
          await claim();
        }
      }
      writesLedger = false;
      return db.batch(statements);
    },
    exec: (query) => db.exec(query),
    withSession: () => db.withSession(),
    dump: () => db.dump(),
  };
}

/**
 * 最終額の一致を確かめる筋書きを1つ動かし、役割と軸ごとの`残高/累計評価額`を返す。
 * Bさんの評価は、`USER`では最初から本人へ、それ以外では3つの宛先（X＋100・X＋20・X−30、Yの＋40は1つ目の宛先）へ登録する。
 * `CLAIM_ONCE`は3つの宛先を1回で、`CLAIM_TWICE`は1つ目と残りの2回に分けて受領し、その後に同じ評価を続けて登録する。
 * Aさんは受け取ったYの30％をXの重みで、Bさんは受け取った額の50％をZの重みで配る。
 */
async function runScenario(
  variant: "USER" | "CLAIM_ONCE" | "CLAIM_TWICE",
): Promise<Record<string, string>> {
  const { actor, axes, users } = await setUp(["X", "Y", "Z"], ["A", "B", "C", "D", "E"]);
  const { X, Y, Z } = axes;
  const { A, B, C, D, E } = users;
  const keys = [destination(), destination(), destination()] as const;
  const toB = (index: number) => (variant === "USER" ? undefined : keys[index]);
  await registerSetting(actor, A, [X], { percent: "30" });
  await registerSetting(actor, B, [Z], { percent: "50" });
  await evaluate(X, C, "100");
  await evaluate(Z, D, "50");
  await evaluate(Z, E, "30");
  await evaluate(X, B, "100", toB(0));
  await evaluate(X, B, "20", toB(1));
  await evaluate(X, B, "-30", toB(2));
  await evaluate(Y, A, "100");
  await evaluate(Y, B, "40", toB(0));
  await evaluate(Z, E, "10");
  await evaluate(Y, A, "60");
  const claims =
    variant === "CLAIM_ONCE"
      ? [[...keys]]
      : variant === "CLAIM_TWICE"
        ? [[keys[0]], [keys[1], keys[2]]]
        : [];
  for (const recipientKeys of claims) {
    const { triggerId } = await claimForTest({ userId: B, recipientKeys });
    await advanceUntilCompleted(triggerId);
  }
  await evaluate(X, B, "10");
  await evaluate(Y, A, "50");
  return amountsOf(users, axes);
}

/**
 * 受領で後の分配の成否が変わる筋書きを1つ動かし、役割と軸ごとの`残高/累計評価額`と、受領の契機が書いた訂正の行を返す。
 * Aさんは受け取ったYの20％をXの重みで、Bさんは受け取った額の50％をPDの重みで配り、PDの評価はEさんだけが持つ。
 * Bさんの評価X＋100は、`USER`では最初から本人へ、`CLAIM`では宛先へ登録し、Cさんの評価X＋100とAさんへの評価Y＋10の20件の後に受領する。
 * 受領でBさんのXの50がEさんへ配られると、Aさんの各分配の枠2ではEさんの候補額が最小単位未満になり、成立していた分配は不成立に変わる。
 */
async function runLaterDistributionScenario(
  variant: "USER" | "CLAIM",
): Promise<{ amounts: Record<string, string>; correctionRows: string[] }> {
  const { actor, axes, users } = await setUp(["X", "Y", "PD"], ["A", "B", "C", "E"]);
  const { X, Y, PD } = axes;
  const { A, B, C, E } = users;
  const pending = destination();
  await registerSetting(actor, A, [X], { percent: "20" });
  await registerSetting(actor, B, [PD], { percent: "50" });
  await evaluate(PD, E, "1");
  await evaluate(X, actor, "100", variant === "USER" ? `USER:${B}` : pending);
  await evaluate(X, C, "100");
  for (let index = 0; index < 20; index += 1) await evaluate(Y, A, "10");
  let correctionRows: string[] = [];
  if (variant === "CLAIM") {
    const { triggerId } = await claimForTest({ userId: B, recipientKeys: [pending] });
    await advanceUntilCompleted(triggerId);
    correctionRows = await correctionRowsOf(triggerId);
  }
  return { amounts: await amountsOf(users, axes), correctionRows };
}

/**
 * 役割と軸ごとの`残高/累計評価額`を読む（口座がなければ`0/0`）。
 */
async function amountsOf(
  users: Record<string, string>,
  axes: Record<string, string>,
): Promise<Record<string, string>> {
  const amounts: Record<string, string> = {};
  for (const [role, person] of Object.entries(users)) {
    for (const [axis, criterionId] of Object.entries(axes)) {
      const account = (await accountOf(person, criterionId)) as {
        balance: string;
        evaluation_total: string;
      } | null;
      amounts[`${role}${axis}`] = `${account?.balance ?? "0"}/${account?.evaluation_total ?? "0"}`;
    }
  }
  return amounts;
}
