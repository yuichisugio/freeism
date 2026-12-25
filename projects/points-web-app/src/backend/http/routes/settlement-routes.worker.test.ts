import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { D1SettlementRepository } from "../../infrastructure/db/repositories/d1-settlement-repository";
import { captureAuditLogs } from "../../test/support/csv-imports";
import { watchPointsD1Calls } from "../../test/support/d1-calls";
import { createDpopTestProof, generateDpopTestKey } from "../../test/support/dpop";
import { insertEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import { pointResultsOf } from "../../test/support/notifications";
import {
  obtainTokens,
  type OAuthTestClient,
  registerOAuthClient,
  routeAppOriginToWorker,
} from "../../test/support/oauth-clients";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { insertAmountVisibility, insertPointAccount } from "../../test/support/point-ledger";
import { APP_ORIGIN, createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { updateUserRow } from "../../test/support/user-rows";

const SETTLEMENT_PATH = "/api/v1/settlement-debits";
const SETTLEMENT_URL = `${APP_ORIGIN}${SETTLEMENT_PATH}`;

beforeEach(() => {
  // Workerが自分の`/api/auth/jwks`を取りに行く要求を、テスト用の入口へ回す。
  routeAppOriginToWorker();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 精算を呼び出す外部サービスと、そのOAuthクライアント。
 * 回数制限の枠がテストをまたがないよう、テストごとに別のクライアントを登録する。
 */
interface Market {
  client: OAuthTestClient;
  server: TestBrowser;
}

/**
 * クライアントへ`points:edit`で認可した落札者と、そのAccess Token。
 */
interface Winner {
  userId: string;
  browser: TestBrowser;
  accessToken: string;
}

/**
 * 精算の本文の、落札者1人分の要素。
 */
interface WinnerBody {
  accessToken: string;
  dpopProof: string;
  components: { evaluationCriterionId: string; requiredAmount: string }[];
}

/**
 * 新しい本人がOAuthクライアントを登録し、精算を呼び出す外部サービスを用意する。
 */
async function setUpMarket(): Promise<Market> {
  const { browser } = await signInAsNewUser();
  return { client: await registerOAuthClient(browser), server: createTestBrowser() };
}

/**
 * 新しい本人（指定すればその本人）が、クライアントへ指定したscopeで認可する。
 */
async function authorizeWinner(
  { client }: Market,
  {
    scope = "openid points:edit",
    owner,
  }: { scope?: string; owner?: Omit<Winner, "accessToken"> } = {},
): Promise<Winner> {
  const { browser, userId } = owner ?? (await signInAsNewUser());
  const tokens = await obtainTokens(browser, client, scope);
  return { userId, browser, accessToken: tokens.access_token };
}

/**
 * 落札者のAccess Tokenと、精算の要求へのDPoP proofと、評価軸ごとの必要額から、本文の要素を作る。
 * proofの`htu`と鍵は、指定すれば替える。
 */
async function winnerBodyOf(
  { client }: Market,
  winner: Pick<Winner, "accessToken">,
  components: Record<string, string>,
  { url = SETTLEMENT_URL, key = client.dpopKey }: { url?: string; key?: CryptoKeyPair } = {},
): Promise<WinnerBody> {
  return {
    accessToken: winner.accessToken,
    dpopProof: await createDpopTestProof(key, {
      method: "POST",
      url,
      accessToken: winner.accessToken,
    }),
    components: Object.entries(components).map(([evaluationCriterionId, requiredAmount]) => ({
      evaluationCriterionId,
      requiredAmount,
    })),
  };
}

/**
 * 精算を、指定した`Idempotency-Key`で送る。
 */
function settle(
  { server }: Market,
  winners: readonly WinnerBody[],
  idempotencyKey: string = crypto.randomUUID(),
): Promise<Response> {
  return sendJson(
    server,
    "POST",
    SETTLEMENT_PATH,
    { winners },
    { "idempotency-key": idempotencyKey },
  );
}

/**
 * Problem Detailsの状態・`code`・`rejectedWinners`・`errors`の項目を返す。
 */
async function problemOf(response: Response) {
  const body = await response.json<{
    code: string;
    rejectedWinners?: unknown;
    errors?: { field?: string; code: string }[];
  }>();
  return {
    status: response.status,
    code: body.code,
    rejectedWinners: body.rejectedWinners,
    fields: body.errors?.map(({ field }) => field),
  };
}

/**
 * 評価軸を、利用中・公開・単位1で入れる。
 */
function insertCriterion(
  updatedByUserId: string,
  options: { name?: string; status?: "ACTIVE" | "INACTIVE"; isPublic?: boolean } = {},
): Promise<string> {
  return insertEvaluationCriterion({ updatedByUserId, ...options });
}

/**
 * 本人の口座の残高・累計評価額・`version`を読む。
 */
async function accountOf(userId: string, evaluationCriterionId: string) {
  return env.DB.prepare(
    "SELECT balance, evaluation_total, version FROM point_account WHERE user_id = ? AND evaluation_criterion_id = ?",
  )
    .bind(userId, evaluationCriterionId)
    .first<{ balance: string; evaluation_total: string; version: number }>();
}

/**
 * 指定した本人の精算の行を、挿入した順に読む。
 */
async function settlementRowsOf(userIds: readonly string[]) {
  const { results } = await env.DB.prepare(
    `SELECT id, user_id, evaluation_criterion_id, delta_amount, affects_evaluation_total,
      origin_ledger_entry_id, target_ledger_entry_id, recipient_key, received_at, created_at,
      actor_user_id, request_id, settlement_client_id, evaluation_month, idempotency_key
    FROM point_ledger_entry
    WHERE entry_type = 'SETTLEMENT_DEBIT' AND user_id IN (SELECT value FROM json_each(?))
    ORDER BY rowid`,
  )
    .bind(JSON.stringify(userIds))
    .all<Record<string, unknown>>();
  return results;
}

/**
 * DPoP proofの再送の予約の行数を数える。
 */
async function dpopReservationCount(): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT count(*) AS count FROM verification WHERE identifier LIKE 'dpop-proof:%'",
  ).first<{ count: number }>();
  return row!.count;
}

/**
 * 精算の最初の読み取りの直後に、指定した変更を加える。
 */
function changeAfterFirstRead(change: () => Promise<unknown>): void {
  vi.spyOn(D1SettlementRepository.prototype, "readState").mockImplementationOnce(async function (
    this: D1SettlementRepository,
    ...args
  ) {
    // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
    const state = await this.readState(...args);
    await change();
    return state;
  });
}

/**
 * 落札者の一括引き落としを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1settlement-debits
 */
describe("落札精算の引き落とし", () => {
  it("全落札者の引き落としを一括で確定し、本人・評価軸ごとの行と口座・通知・監査を残す", async () => {
    const market = await setUpMarket();
    const tanaka = await authorizeWinner(market);
    const sato = await authorizeWinner(market);
    const axisX = await insertCriterion(tanaka.userId, { isPublic: false });
    const axisY = await insertCriterion(tanaka.userId);
    await insertPointAccount({
      userId: tanaka.userId,
      evaluationCriterionId: axisX,
      balance: "100",
      evaluationTotal: "100",
    });
    await insertPointAccount({ userId: sato.userId, evaluationCriterionId: axisX, balance: "20" });
    await insertPointAccount({ userId: sato.userId, evaluationCriterionId: axisY, balance: "15" });
    const auditLogs = captureAuditLogs();

    const response = await settle(market, [
      await winnerBodyOf(market, tanaka, { [axisX]: "60" }),
      await winnerBodyOf(market, sato, { [axisY]: "10", [axisX]: "20" }),
    ]);

    expect(response.status).toBe(200);
    const body = await response.json<{ data: { status: string; debitedAt: string } }>();
    expect(body.data).toEqual({ status: "DEBITED", debitedAt: expect.any(String) });
    const rows = await settlementRowsOf([tanaka.userId, sato.userId]);
    const [first] = rows;
    const committedAt = Date.parse(body.data.debitedAt);
    expect(rows).toEqual([
      {
        id: first!.id,
        user_id: tanaka.userId,
        evaluation_criterion_id: axisX,
        delta_amount: "-60",
        affects_evaluation_total: 0,
        origin_ledger_entry_id: first!.id,
        target_ledger_entry_id: first!.id,
        recipient_key: `USER:${tanaka.userId}`,
        received_at: committedAt,
        created_at: committedAt,
        actor_user_id: null,
        request_id: response.headers.get("x-request-id"),
        settlement_client_id: market.client.clientId,
        evaluation_month: null,
        idempotency_key: null,
      },
      ...[axisX, axisY]
        .toSorted()
        .map((axis) =>
          expect.objectContaining({ user_id: sato.userId, evaluation_criterion_id: axis }),
        ),
    ]);
    for (const row of rows.slice(1)) {
      expect(row).toMatchObject({
        origin_ledger_entry_id: first!.id,
        target_ledger_entry_id: row.id,
        recipient_key: `USER:${sato.userId}`,
        actor_user_id: null,
        request_id: null,
        settlement_client_id: null,
      });
    }
    expect(await accountOf(tanaka.userId, axisX)).toEqual({
      balance: "40",
      evaluation_total: "100",
      version: 2,
    });
    expect((await accountOf(sato.userId, axisX))?.balance).toBe("0");
    expect((await accountOf(sato.userId, axisY))?.balance).toBe("5");
    expect(await pointResultsOf(tanaka.userId)).toEqual([
      { operation: "SETTLEMENT", amounts: { [axisX]: "-60" } },
    ]);
    expect(await pointResultsOf(sato.userId)).toEqual([
      expect.objectContaining({ operation: "SETTLEMENT" }),
    ]);
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "debitPointSettlement",
        resourceType: "SETTLEMENT",
        outcome: "SUCCESS",
      }),
    ]);
  });

  it("必要額0の明細は行・口座・通知を作らず、全員が0なら結果だけを保存して再送に同じ結果を返す", async () => {
    const market = await setUpMarket();
    const payer = await authorizeWinner(market);
    const zero = await authorizeWinner(market);
    const axis = await insertCriterion(payer.userId);
    await insertPointAccount({ userId: payer.userId, evaluationCriterionId: axis, balance: "5" });

    const mixed = await settle(market, [
      await winnerBodyOf(market, payer, { [axis]: "5" }),
      await winnerBodyOf(market, zero, { [axis]: "0" }),
    ]);
    const key = crypto.randomUUID();
    const allZero = await settle(
      market,
      [await winnerBodyOf(market, zero, { [axis]: "0.00" })],
      key,
    );
    const resent = await settle(market, [await winnerBodyOf(market, zero, { [axis]: "0" })], key);

    expect(mixed.status).toBe(200);
    expect(allZero.status).toBe(200);
    expect(resent.status).toBe(200);
    expect((await resent.json<{ data: unknown }>()).data).toEqual(
      (await allZero.json<{ data: unknown }>()).data,
    );
    expect(await settlementRowsOf([zero.userId])).toEqual([]);
    expect(await accountOf(zero.userId, axis)).toBeNull();
    expect(await pointResultsOf(zero.userId)).toEqual([]);
    expect(await settlementRowsOf([payer.userId])).toHaveLength(1);
  });

  it("同じキー・同じ内容の再送は、今の残高を見ずに初回と同じ結果を返し、内容が違えば409 IDEMPOTENCY_KEY_REUSEDにする", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    const other = await insertCriterion(winner.userId);
    await insertPointAccount({ userId: winner.userId, evaluationCriterionId: axis, balance: "10" });
    const key = crypto.randomUUID();
    const auditLogs = captureAuditLogs();

    const first = await settle(market, [await winnerBodyOf(market, winner, { [axis]: "10" })], key);
    const resent = await settle(
      market,
      [await winnerBodyOf(market, winner, { [axis]: "10.0" })],
      key,
    );
    const changedAmount = await settle(
      market,
      [await winnerBodyOf(market, winner, { [axis]: "9" })],
      key,
    );
    const changedCriterion = await settle(
      market,
      [await winnerBodyOf(market, winner, { [axis]: "10", [other]: "0" })],
      key,
    );

    expect(first.status).toBe(200);
    expect(resent.status).toBe(200);
    const firstBody = await first.json<{ data: unknown; meta: { requestId: string } }>();
    const resentBody = await resent.json<{ data: unknown; meta: { requestId: string } }>();
    expect(resentBody.data).toEqual(firstBody.data);
    expect(resentBody.meta.requestId).not.toBe(firstBody.meta.requestId);
    expect(await problemOf(changedAmount)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await problemOf(changedCriterion)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await settlementRowsOf([winner.userId])).toHaveLength(1);
    expect(auditLogs()).toEqual([expect.objectContaining({ outcome: "SUCCESS" })]);
  });

  it("同じ本人の複数の名義の必要額を合算し、足りなければその本人の全名義を残高不足とし、何も確定しない", async () => {
    const market = await setUpMarket();
    const owner = await authorizeWinner(market);
    const secondName = await authorizeWinner(market, { owner });
    const enough = await authorizeWinner(market);
    const axis = await insertCriterion(owner.userId);
    await insertPointAccount({ userId: owner.userId, evaluationCriterionId: axis, balance: "100" });
    await insertPointAccount({ userId: enough.userId, evaluationCriterionId: axis, balance: "1" });
    const auditLogs = captureAuditLogs();

    const response = await settle(market, [
      await winnerBodyOf(market, owner, { [axis]: "60" }),
      await winnerBodyOf(market, enough, { [axis]: "1" }),
      await winnerBodyOf(market, secondName, { [axis]: "50" }),
    ]);

    expect(await problemOf(response)).toEqual({
      status: 409,
      code: "INSUFFICIENT_BALANCE",
      rejectedWinners: [
        { index: 0, reason: "INSUFFICIENT_BALANCE" },
        { index: 2, reason: "INSUFFICIENT_BALANCE" },
      ],
      fields: undefined,
    });
    expect(await settlementRowsOf([owner.userId, enough.userId])).toEqual([]);
    expect((await accountOf(owner.userId, axis))?.balance).toBe("100");
    expect(auditLogs()).toEqual([
      expect.objectContaining({ outcome: "REJECTED", code: "INSUFFICIENT_BALANCE" }),
    ]);
  });

  it("退会済み・ログイン停止中・同意を取り消した本人と残高不足の本人が両方いれば、落札者ごとに理由を分け、全体を認可の理由にする", async () => {
    const market = await setUpMarket();
    const closed = await authorizeWinner(market);
    const banned = await authorizeWinner(market);
    const revoked = await authorizeWinner(market);
    const poor = await authorizeWinner(market);
    const axis = await insertCriterion(poor.userId);
    await updateUserRow(closed.userId, { pointsStatus: "CLOSED" });
    await updateUserRow(banned.userId, { banned: true });
    await env.DB.prepare("DELETE FROM oauth_consent WHERE user_id = ?").bind(revoked.userId).run();

    const response = await settle(market, [
      await winnerBodyOf(market, poor, { [axis]: "1" }),
      await winnerBodyOf(market, closed, { [axis]: "0" }),
      await winnerBodyOf(market, banned, { [axis]: "0" }),
      await winnerBodyOf(market, revoked, { [axis]: "0" }),
    ]);

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "AUTHORIZATION_UNAVAILABLE",
      rejectedWinners: [
        { index: 0, reason: "INSUFFICIENT_BALANCE" },
        { index: 1, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 2, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 3, reason: "AUTHORIZATION_UNAVAILABLE" },
      ],
    });
  });

  it("トークンかDPoP proofを検証できない落札者だけを、残高を見ずにAUTHORIZATION_UNAVAILABLEで返す", async () => {
    const market = await setUpMarket();
    const valid = await authorizeWinner(market);
    const wrongUrl = await authorizeWinner(market);
    const wrongKey = await authorizeWinner(market);
    const readOnly = await authorizeWinner(market, { scope: "openid points:read" });
    const axis = await insertCriterion(valid.userId);

    const response = await settle(market, [
      await winnerBodyOf(market, valid, { [axis]: "1" }),
      await winnerBodyOf(market, wrongUrl, { [axis]: "0" }, { url: `${APP_ORIGIN}/api/v1/other` }),
      await winnerBodyOf(market, wrongKey, { [axis]: "0" }, { key: await generateDpopTestKey() }),
      await winnerBodyOf(market, readOnly, { [axis]: "0" }),
      { ...(await winnerBodyOf(market, valid, { [axis]: "0" })), accessToken: "not-a-token" },
    ]);

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "AUTHORIZATION_UNAVAILABLE",
      rejectedWinners: [1, 2, 3, 4].map((index) => ({
        index,
        reason: "AUTHORIZATION_UNAVAILABLE",
      })),
    });
  });

  it("使用済みのDPoP proofと、同じ要求の中で重なるproofの落札者を、AUTHORIZATION_UNAVAILABLEで返す", async () => {
    const market = await setUpMarket();
    const first = await authorizeWinner(market);
    const second = await authorizeWinner(market);
    const axis = await insertCriterion(first.userId);
    const used = await winnerBodyOf(market, first, { [axis]: "0" });
    expect((await settle(market, [used])).status).toBe(200);
    const duplicated = await winnerBodyOf(market, second, { [axis]: "0" });

    const replayed = await settle(market, [
      await winnerBodyOf(market, second, { [axis]: "0" }),
      used,
    ]);
    const doubled = await settle(market, [duplicated, duplicated]);

    expect(await problemOf(replayed)).toMatchObject({
      status: 409,
      rejectedWinners: [{ index: 1, reason: "AUTHORIZATION_UNAVAILABLE" }],
    });
    expect(await problemOf(doubled)).toMatchObject({
      status: 409,
      rejectedWinners: [
        { index: 0, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 1, reason: "AUTHORIZATION_UNAVAILABLE" },
      ],
    });
  });

  it("トークンのクライアントが混在していれば、403 ACCESS_TOKEN_CLIENT_MISMATCHで要求全体を拒否する", async () => {
    const market = await setUpMarket();
    const otherMarket = await setUpMarket();
    const winner = await authorizeWinner(market);
    const otherWinner = await authorizeWinner(otherMarket);
    const axis = await insertCriterion(winner.userId);
    const body = [
      await winnerBodyOf(market, winner, { [axis]: "0" }),
      await winnerBodyOf(otherMarket, otherWinner, { [axis]: "0" }),
    ];
    const reservationsBefore = await dpopReservationCount();

    const response = await settle(market, body);

    expect(await problemOf(response)).toMatchObject({
      status: 403,
      code: "ACCESS_TOKEN_CLIENT_MISMATCH",
    });
    expect(await dpopReservationCount()).toBe(reservationsBefore);
  });

  it("存在しない評価軸は404、必要額0の明細を含め停止中の評価軸は409 EVALUATION_CRITERION_INACTIVEで、要求全体を拒否する", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const active = await insertCriterion(winner.userId);
    const inactive = await insertCriterion(winner.userId, { status: "INACTIVE" });
    await insertPointAccount({
      userId: winner.userId,
      evaluationCriterionId: active,
      balance: "5",
    });

    const missing = await settle(market, [
      await winnerBodyOf(market, winner, { [inactive]: "0", "criterion-missing": "0" }),
    ]);
    const stopped = await settle(market, [
      await winnerBodyOf(market, winner, { [active]: "9", [inactive]: "0" }),
    ]);

    expect(await problemOf(missing)).toMatchObject({ status: 404, code: "RESOURCE_NOT_FOUND" });
    expect(await problemOf(stopped)).toMatchObject({
      status: 409,
      code: "EVALUATION_CRITERION_INACTIVE",
      rejectedWinners: undefined,
    });
  });

  it("必要額の書式・負数・同じ落札者の中で重なる評価軸・空の配列を、422 VALIDATION_FAILEDと項目のパスで拒否する", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    const body = await winnerBodyOf(market, winner, { [axis]: "1" });

    const invalidAmounts = await settle(market, [
      { ...body, components: [{ evaluationCriterionId: axis, requiredAmount: "1.00001" }] },
      { ...body, components: [{ evaluationCriterionId: axis, requiredAmount: "-1" }] },
      {
        ...body,
        components: [
          { evaluationCriterionId: axis, requiredAmount: "1" },
          { evaluationCriterionId: axis, requiredAmount: "2" },
        ],
      },
      { ...body, components: [] },
    ]);
    const noWinners = await settle(market, []);

    expect(await problemOf(invalidAmounts)).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      fields: [
        "winners.0.components.0.requiredAmount",
        "winners.1.components.0.requiredAmount",
        "winners.2.components.1",
        "winners.3.components",
      ],
    });
    expect(await problemOf(noWinners)).toMatchObject({ status: 422, fields: ["winners"] });
  });

  it("Idempotency-Keyがなければ400、本文が1MiBを超えれば413、別のoriginからのJSONでない本文は要求元の検査をせずに415で、業務処理をしない", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    const body = await winnerBodyOf(market, winner, { [axis]: "0" });

    const withoutKey = await sendJson(market.server, "POST", SETTLEMENT_PATH, { winners: [body] });
    const tooLarge = await sendJson(
      market.server,
      "POST",
      SETTLEMENT_PATH,
      { winners: [body], padding: "x".repeat(1_048_576) },
      { "idempotency-key": crypto.randomUUID() },
    );
    const notJson = await market.server.fetch(SETTLEMENT_PATH, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        "idempotency-key": crypto.randomUUID(),
        origin: "https://markets.example.com",
      },
      body: JSON.stringify({ winners: [body] }),
    });

    expect(await problemOf(withoutKey)).toMatchObject({
      status: 400,
      code: "IDEMPOTENCY_KEY_REQUIRED",
    });
    expect(await problemOf(tooLarge)).toMatchObject({
      status: 413,
      code: "REQUEST_BODY_TOO_LARGE",
    });
    expect(await problemOf(notJson)).toMatchObject({
      status: 415,
      code: "CONTENT_TYPE_UNSUPPORTED",
    });
  });

  it("Cookieのセッションでは精算できず、本文のトークンで認証する", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    const body = await winnerBodyOf(market, winner, { [axis]: "0" });

    const withCookie = await sendJson(
      winner.browser,
      "POST",
      SETTLEMENT_PATH,
      { winners: [{ ...body, accessToken: "not-a-token" }] },
      { "idempotency-key": crypto.randomUUID() },
    );

    expect(await problemOf(withCookie)).toMatchObject({
      status: 409,
      rejectedWinners: [{ index: 0, reason: "AUTHORIZATION_UNAVAILABLE" }],
    });
  });

  it("呼び出し元のClient IDの枠で、落札者の人数によらず1要求を1回と数え、61回目をproofを予約せずに429 RATE_LIMITEDにする", async () => {
    const market = await setUpMarket();
    const first = await authorizeWinner(market);
    const second = await authorizeWinner(market);
    const axis = await insertCriterion(first.userId);
    await waitForFreshRateLimitWindow();

    const statuses: number[] = [];
    for (let count = 0; count < 60; count += 1) {
      const response = await settle(market, [
        await winnerBodyOf(market, first, { [axis]: "0" }),
        await winnerBodyOf(market, second, { [axis]: "0" }),
      ]);
      statuses.push(response.status);
    }
    const exceededBody = [await winnerBodyOf(market, first, { [axis]: "0" })];
    const reservationsBefore = await dpopReservationCount();
    const exceeded = await settle(market, exceededBody);

    expect(new Set(statuses)).toEqual(new Set([200]));
    expect(exceeded.status).toBe(429);
    expect(await dpopReservationCount()).toBe(reservationsBefore);
    expect(exceeded.headers.get("retry-after")).toBe("60");
    expect(await problemOf(exceeded)).toMatchObject({ code: "RATE_LIMITED" });
  }, 60_000);

  it("同じ本人への別々のキーの要求が同時に届いても、残高を超えて引き落とさない", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    await insertPointAccount({ userId: winner.userId, evaluationCriterionId: axis, balance: "10" });

    const firstBody = await winnerBodyOf(market, winner, { [axis]: "7" });
    const secondBody = await winnerBodyOf(market, winner, { [axis]: "6" });
    const responses = await Promise.all([
      settle(market, [firstBody]),
      settle(market, [secondBody]),
    ]);

    expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 409]);
    const rejected = responses.find(({ status }) => status === 409)!;
    expect(await problemOf(rejected)).toMatchObject({ code: "INSUFFICIENT_BALANCE" });
    expect(await settlementRowsOf([winner.userId])).toHaveLength(1);
    expect(["3", "4"]).toContain((await accountOf(winner.userId, axis))?.balance);
  });

  it("同じキーの要求が同時に届いても、引き落としを1回だけ確定し、両方に同じ結果を返す", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    await insertPointAccount({ userId: winner.userId, evaluationCriterionId: axis, balance: "10" });
    const key = crypto.randomUUID();

    const firstBody = await winnerBodyOf(market, winner, { [axis]: "7" });
    const secondBody = await winnerBodyOf(market, winner, { [axis]: "7" });
    const responses = await Promise.all([
      settle(market, [firstBody], key),
      settle(market, [secondBody], key),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const [first, second] = await Promise.all(
      responses.map((response) => response.json<{ data: unknown }>()),
    );
    expect(second!.data).toEqual(first!.data);
    expect(await settlementRowsOf([winner.userId])).toHaveLength(1);
    expect((await accountOf(winner.userId, axis))?.balance).toBe("3");
  });

  it("D1の呼び出し回数は、落札者の人数によらず変わらない", async () => {
    const market = await setUpMarket();
    const winners: Winner[] = [];
    for (let count = 0; count < 5; count += 1) winners.push(await authorizeWinner(market));
    const axis = await insertCriterion(winners[0]!.userId);
    for (const { userId } of winners) {
      await insertPointAccount({ userId, evaluationCriterionId: axis, balance: "10" });
    }
    const pointsD1CallsOf = watchPointsD1Calls();
    // 自分のJWKSを取りに行く要求を、測る前の要求で済ませる。
    expect(
      (await settle(market, [await winnerBodyOf(market, winners[0]!, { [axis]: "1" })])).status,
    ).toBe(200);

    const oneCalls = await pointsD1CallsOf(async () =>
      settle(market, [await winnerBodyOf(market, winners[0]!, { [axis]: "1" })]),
    );
    const fiveCalls = await pointsD1CallsOf(async () =>
      settle(
        market,
        await Promise.all(winners.map((winner) => winnerBodyOf(market, winner, { [axis]: "1" }))),
      ),
    );

    // 冪等性の結果の検索、状態の読み取り、確定、proofの予約の4回とする。
    expect(oneCalls).toEqual([4]);
    expect(fiveCalls).toEqual([4]);
  });

  it.each([
    {
      name: "必要額0の本人が同意を取り消せば、409 AUTHORIZATION_UNAVAILABLE",
      change: ({ zero }: { zero: Winner; axis: string }) =>
        env.DB.prepare("DELETE FROM oauth_consent WHERE user_id = ?").bind(zero.userId).run(),
      problem: {
        status: 409,
        code: "AUTHORIZATION_UNAVAILABLE",
        rejectedWinners: [{ index: 1, reason: "AUTHORIZATION_UNAVAILABLE" }],
      },
    },
    {
      name: "評価軸が停止されれば、409 EVALUATION_CRITERION_INACTIVE",
      change: ({ axis }: { zero: Winner; axis: string }) =>
        env.DB.prepare("UPDATE evaluation_criterion SET status = 'INACTIVE' WHERE id = ?")
          .bind(axis)
          .run(),
      problem: { status: 409, code: "EVALUATION_CRITERION_INACTIVE" },
    },
  ])(
    "確定が読んだ後に前提が変われば、読み直して何も確定しない（$name）",
    async ({ change, problem }) => {
      const market = await setUpMarket();
      const payer = await authorizeWinner(market);
      const zero = await authorizeWinner(market);
      const axis = await insertCriterion(payer.userId);
      await insertPointAccount({
        userId: payer.userId,
        evaluationCriterionId: axis,
        balance: "10",
      });
      const body = [
        await winnerBodyOf(market, payer, { [axis]: "3" }),
        await winnerBodyOf(market, zero, { [axis]: "0" }),
      ];
      changeAfterFirstRead(() => change({ zero, axis }));

      const response = await settle(market, body);

      expect(await problemOf(response)).toMatchObject(problem);
      expect(await settlementRowsOf([payer.userId, zero.userId])).toEqual([]);
      expect(await accountOf(payer.userId, axis)).toMatchObject({ balance: "10", version: 1 });
    },
  );

  it("確定が読んだ後に口座が更新されたら、読み直して最新の残高で確定する", async () => {
    const market = await setUpMarket();
    const winner = await authorizeWinner(market);
    const axis = await insertCriterion(winner.userId);
    await insertPointAccount({ userId: winner.userId, evaluationCriterionId: axis, balance: "10" });
    const body = [await winnerBodyOf(market, winner, { [axis]: "3" })];
    changeAfterFirstRead(() =>
      env.DB.prepare(
        "UPDATE point_account SET balance = '5', version = version + 1 WHERE user_id = ? AND evaluation_criterion_id = ?",
      )
        .bind(winner.userId, axis)
        .run(),
    );

    const response = await settle(market, body);

    expect(response.status).toBe(200);
    expect(await settlementRowsOf([winner.userId])).toHaveLength(1);
    expect(await accountOf(winner.userId, axis)).toMatchObject({ balance: "2", version: 3 });
  });
});

/**
 * 精算の履歴の、精算したサービスの表示を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
describe("精算の履歴", () => {
  /**
   * 利用者の履歴の最初の1件を、指定したブラウザで取得する。
   */
  async function latestHistoryItemOf(browser: TestBrowser, userId: string) {
    const response = await sendJson(browser, "QUERY", `/api/v1/users/${userId}/history`, {});
    expect(response.status).toBe(200);
    return (await response.json<{ data: Record<string, unknown>[] }>()).data[0];
  }

  it("本人用・公開の履歴とJSONエクスポートで、2人目以降の落札者にも精算したサービスのClient IDと名前を返し、クライアントの削除後は名前をnullにする", async () => {
    const market = await setUpMarket();
    const first = await authorizeWinner(market);
    const second = await authorizeWinner(market);
    const axis = await insertCriterion(first.userId);
    for (const { userId } of [first, second]) {
      await insertPointAccount({ userId, evaluationCriterionId: axis, balance: "10" });
    }
    await updateUserRow(second.userId, { isProfilePublic: true, isHistoryPublic: true });
    await insertAmountVisibility({
      userId: second.userId,
      evaluationCriterionId: axis,
      isBalancePublic: true,
    });
    expect(
      (
        await settle(market, [
          await winnerBodyOf(market, first, { [axis]: "1" }),
          await winnerBodyOf(market, second, { [axis]: "2" }),
        ])
      ).status,
    ).toBe(200);

    const own = await latestHistoryItemOf(second.browser, second.userId);
    const publicItem = await latestHistoryItemOf(createTestBrowser(), second.userId);
    const exported = await sendJson(second.browser, "QUERY", "/api/v1/me/data-export", {});
    await env.DB.prepare("DELETE FROM oauth_client WHERE client_id = ?")
      .bind(market.client.clientId)
      .run();
    const afterDeletion = await latestHistoryItemOf(first.browser, first.userId);

    expect(own).toMatchObject({
      kind: "SETTLEMENT",
      changes: [expect.objectContaining({ evaluationCriterionId: axis, deltaAmount: "-2" })],
      settlementClient: { clientId: market.client.clientId, name: "テスト用アプリ" },
    });
    expect(publicItem).toMatchObject({
      kind: "SETTLEMENT",
      settlementClient: { clientId: market.client.clientId, name: "テスト用アプリ" },
    });
    expect(
      (await exported.json<{ reference: { ledgerEntries: unknown[] } }>()).reference.ledgerEntries,
    ).toEqual([
      expect.objectContaining({ kind: "SETTLEMENT", settlementClient: own!.settlementClient }),
    ]);
    expect(afterDeletion).toMatchObject({
      kind: "SETTLEMENT",
      settlementClient: { clientId: market.client.clientId, name: null },
    });
  });
});

// --------------------------------------------------

/**
 * Rate Limiting bindingのローカルの模擬動作は、60秒の枠を時計の分の区切りで切り替える。
 * 61回の要求が途中で次の枠へまたがらないよう、枠の終わりの20秒間は次の枠まで待つ。
 */
async function waitForFreshRateLimitWindow(): Promise<void> {
  const remainingMs = 60_000 - (Date.now() % 60_000);
  if (remainingMs < 20_000) await scheduler.wait(remainingMs + 100);
}
