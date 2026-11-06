import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { problemResponse, sequentialResponses } from "../test/support/api-responses";
import { server } from "../test/support/msw-server";
import { apiQueryOptions } from "./api-query";
import type { IncompleteOperation } from "./incomplete-operations";
import { createQueryClient } from "./query-client";
import { useConfirmedCommit } from "./use-confirmed-commit";

/**
 * 未完了の確定要求を保存する`localStorage`のキー。
 */
const STORAGE_KEY = "freeism-incomplete-operations";

/**
 * 確定の経路。
 */
const TRANSFER_PATH = "/me/transfers";
const CSV_PATH = "/csv-imports/transfers";

/**
 * 1時間と24時間のミリ秒。
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * 確定の応答の`data`。
 */
type Progress = { completion: "COMPLETED" | "INCOMPLETE"; lastCompletedRow?: number };

/**
 * 確定の経路へ届いた要求。
 * `storedAtRequest`は、要求が届いた時点で保存していた未完了の確定要求とする。
 */
interface ReceivedCommit {
  idempotencyKey: string | null;
  receivedAt: number;
  body: unknown;
  form: FormData | null;
  storedAtRequest: IncompleteOperation[];
}

/**
 * 保存した未完了の確定要求を読む。
 */
function storedOperations(): IncompleteOperation[] {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as IncompleteOperation[];
}

/**
 * 確定の経路へ、順に返す応答を足し、届いた要求を記録する。
 * 応答を使い切った後は、最後の応答を返し続ける。
 */
function commitRoute(path: string, responses: (() => Response)[]) {
  const received: ReceivedCommit[] = [];
  const respond = sequentialResponses(responses);
  server.use(
    http.all(`/api/v1${path}`, async ({ request }) => {
      const isForm = request.headers.get("Content-Type")?.startsWith("multipart/form-data");
      received.push({
        idempotencyKey: request.headers.get("Idempotency-Key"),
        receivedAt: Date.now(),
        body: isForm ? null : await request.json(),
        form: isForm ? await request.formData() : null,
        storedAtRequest: storedOperations(),
      });
      return respond();
    }),
  );
  return received;
}

/**
 * 確定の成功の応答。
 */
function committed(completion: Progress["completion"], extra: Omit<Progress, "completion"> = {}) {
  return () => HttpResponse.json({ data: { completion, ...extra }, meta: { requestId: "req_1" } });
}

/**
 * Problem Detailsの失敗の応答。
 */
function problem(
  status: number,
  code: string,
  { headers, ...extensions }: { headers?: Record<string, string> } & Record<string, unknown> = {},
) {
  return () => problemResponse(status, { code, ...extensions }, headers);
}

/**
 * 届いた要求どうしの間隔を返す。
 */
function intervalsOf(received: ReceivedCommit[]): number[] {
  return received.slice(1).map(({ receivedAt }, index) => receivedAt - received[index]!.receivedAt);
}

/**
 * 画面と同じQueryClientの既定と、本番の入口と同じStrictModeで、確定の部品を描く。
 */
function renderCommit({
  userId = "u1",
  path = TRANSFER_PATH,
  onConfirmationChanged = () => {},
  onFailed,
}: {
  userId?: string;
  path?: string;
  onConfirmationChanged?: () => void;
  onFailed?: (error: Error) => void;
} = {}) {
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(
    () =>
      useConfirmedCommit<Progress>({
        userId,
        operationId: path === CSV_PATH ? "importTransfersCsv" : "createTransfer",
        path,
        onConfirmationChanged,
        onFailed,
      }),
    { wrapper, reactStrictMode: true },
  );
  return { ...rendered, queryClient };
}

/**
 * 時計を進め、その間の通信と描画の更新を終える。
 */
async function advance(milliseconds = 0) {
  await act(() => vi.advanceTimersByTimeAsync(milliseconds));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * 確認画面から確定を送る部品を、送る要求と保存する内容で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./use-confirmed-commit.ts
 */
describe("確認の後の確定", () => {
  it("同じ確定の再試行は同じキーで送り、確認画面に入り直すと新しいキーで送る", async () => {
    const received = commitRoute(TRANSFER_PATH, [
      problem(503, "DEPENDENCY_UNAVAILABLE"),
      committed("COMPLETED"),
    ]);
    const body = { amount: "10", validationHash: "a".repeat(64) };
    const first = renderCommit();

    act(() => first.result.current.commit({ body }));
    await advance();
    act(() => first.result.current.commit({ body }));
    await advance();
    first.unmount();
    const second = renderCommit();
    act(() => second.result.current.commit({ body }));
    await advance();

    expect(received.map(({ idempotencyKey }) => idempotencyKey)).toEqual([
      received[0]?.idempotencyKey,
      received[0]?.idempotencyKey,
      expect.not.stringMatching(received[0]?.idempotencyKey ?? ""),
    ]);
    expect(received[0]?.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("内容を変えて確定し直すと、新しいキーで送り、前の確定要求を消す", async () => {
    const received = commitRoute(TRANSFER_PATH, [
      problem(503, "DEPENDENCY_UNAVAILABLE"),
      committed("COMPLETED"),
    ]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10", validationHash: "a".repeat(64) } }));
    await advance();
    act(() => result.current.commit({ body: { amount: "20", validationHash: "b".repeat(64) } }));
    await advance();

    expect(new Set(received.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(2);
    expect(received[1]?.storedAtRequest.map(({ idempotencyKey }) => idempotencyKey)).toEqual([
      received[1]?.idempotencyKey,
    ]);
    expect(storedOperations()).toEqual([]);
  });

  it("完了した後に同じ内容で確定すると、新しいキーで送る", async () => {
    const received = commitRoute(TRANSFER_PATH, [committed("COMPLETED")]);
    const body = { amount: "10", validationHash: "a".repeat(64) };
    const { result } = renderCommit();

    act(() => result.current.commit({ body }));
    await advance();
    act(() => result.current.commit({ body }));
    await advance();

    expect(received).toHaveLength(2);
    expect(received[1]?.idempotencyKey).not.toBe(received[0]?.idempotencyKey);
  });

  it("失敗しても自動では送り直さず、失敗を返す", async () => {
    const received = commitRoute(TRANSFER_PATH, [problem(503, "DEPENDENCY_UNAVAILABLE")]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance(60_000);

    expect(received).toHaveLength(1);
    expect(result.current.error).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
  });

  it("本人が送った確定の429は、待ち時間とともに失敗を返し、自動では送り直さない", async () => {
    const received = commitRoute(TRANSFER_PATH, [
      problem(429, "RATE_LIMITED", { headers: { "Retry-After": "10" } }),
    ]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance(60_000);

    expect(received).toHaveLength(1);
    expect(result.current.error).toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 10 });
    expect(storedOperations()).toHaveLength(1);
  });

  it("送る前に未完了の確定要求を保存し、完了したら消す", async () => {
    const received = commitRoute(TRANSFER_PATH, [committed("COMPLETED")]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();

    expect(received[0]?.storedAtRequest).toEqual([
      {
        userId: "u1",
        operationId: "createTransfer",
        path: TRANSFER_PATH,
        idempotencyKey: received[0]?.idempotencyKey,
        body: { amount: "10" },
        createdAt: new Date().toISOString(),
      },
    ]);
    expect(result.current.isCompleted).toBe(true);
    expect(storedOperations()).toEqual([]);
  });

  it("409 CONFIRMATION_CHANGEDでは確認をやり直させ、保存した確定要求を消す", async () => {
    commitRoute(TRANSFER_PATH, [problem(409, "CONFIRMATION_CHANGED")]);
    const onConfirmationChanged = vi.fn();
    const { result } = renderCommit({ onConfirmationChanged });

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();

    expect(onConfirmationChanged).toHaveBeenCalledOnce();
    expect(storedOperations()).toEqual([]);
    expect(result.current.canResend).toBe(false);
  });

  it("確定済みの行を返した409 CONFIRMATION_CHANGEDも、同じキーでは通らないため保存した確定要求を消す", async () => {
    commitRoute(TRANSFER_PATH, [problem(409, "CONFIRMATION_CHANGED", { lastCompletedRow: 3 })]);
    const onConfirmationChanged = vi.fn();
    const { result } = renderCommit({ onConfirmationChanged });

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();

    expect(onConfirmationChanged).toHaveBeenCalledOnce();
    expect(storedOperations()).toEqual([]);
  });

  it.each([
    ["通信の失敗", () => HttpResponse.error()],
    ["サーバーの一時的な失敗", problem(503, "DEPENDENCY_UNAVAILABLE")],
    ["ログインの期限切れ", problem(401, "AUTHENTICATION_REQUIRED")],
    ["確定済みの行を返した失敗", problem(409, "INSUFFICIENT_BALANCE", { lastCompletedRow: 3 })],
    [
      "確定済みの月を返した失敗",
      problem(409, "MONTHLY_EVALUATION_IN_PROGRESS", { lastCompletedMonth: "2026-09" }),
    ],
    ["確定済みの件を返した失敗", problem(422, "VALIDATION_FAILED", { lastCompletedEntry: 1 })],
  ])("%sでは、同じキーで送り直せるよう保存した確定要求を残す", async (_label, response) => {
    commitRoute(TRANSFER_PATH, [response]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();

    expect(result.current.error).not.toBeNull();
    expect(result.current.canResend).toBe(true);
    expect(storedOperations()).toHaveLength(1);
  });

  it("取りやめると、保存した確定要求を消し、同じ内容の次の確定は新しいキーで送る", async () => {
    const received = commitRoute(TRANSFER_PATH, [problem(503, "DEPENDENCY_UNAVAILABLE")]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();
    act(() => result.current.discardPending());

    expect(storedOperations()).toEqual([]);
    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();
    expect(received[1]?.idempotencyKey).not.toBe(received[0]?.idempotencyKey);
  });

  it.each([
    ["完了", committed("COMPLETED")],
    ["失敗", problem(409, "INSUFFICIENT_BALANCE")],
  ])("確定が%sしたら、表示中の取得結果を古いものにする", async (_label, response) => {
    commitRoute(TRANSFER_PATH, [response]);
    const { result, queryClient } = renderCommit();
    const { queryKey } = apiQueryOptions({ path: "/me/point-balances", access: "session" });
    queryClient.setQueryData(queryKey, { data: [] });

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();

    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
  });

  it("INCOMPLETEでは、完了するまで同じキーで3秒ごとに自動で再送する", async () => {
    const received = commitRoute(TRANSFER_PATH, [
      committed("INCOMPLETE", { lastCompletedRow: 1 }),
      committed("INCOMPLETE", { lastCompletedRow: 2 }),
      committed("COMPLETED"),
    ]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();
    expect(result.current.progress).toEqual({ completion: "INCOMPLETE", lastCompletedRow: 1 });
    await advance(2_999);
    expect(received).toHaveLength(1);
    await advance(1);
    await advance(3_000);

    expect(received).toHaveLength(3);
    expect(new Set(received.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(1);
    expect(intervalsOf(received)).toEqual([3_000, 3_000]);
    expect(result.current.progress).toEqual({ completion: "COMPLETED" });
    expect(storedOperations()).toEqual([]);
  });

  it("同じ進み具合のINCOMPLETEが20回続くと、再送の間隔を倍にしていき、60秒で止める", async () => {
    const received = commitRoute(TRANSFER_PATH, [committed("INCOMPLETE")]);
    const { result, unmount } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance(267_000);
    unmount();

    expect(intervalsOf(received)).toEqual([
      ...Array<number>(19).fill(3_000),
      6_000,
      12_000,
      24_000,
      48_000,
      60_000,
      60_000,
    ]);
  });

  it("進み具合が変わると、再送の間隔を3秒に戻す", async () => {
    const received = commitRoute(TRANSFER_PATH, [
      ...Array<() => Response>(21).fill(committed("INCOMPLETE", { lastCompletedRow: 1 })),
      committed("INCOMPLETE", { lastCompletedRow: 2 }),
      committed("COMPLETED"),
    ]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance(78_000);

    expect(intervalsOf(received)).toEqual([...Array<number>(19).fill(3_000), 6_000, 12_000, 3_000]);
    expect(result.current.isCompleted).toBe(true);
  });

  it("自動の再送が429になったら、Retry-Afterの秒数だけ待って再送する", async () => {
    const received = commitRoute(TRANSFER_PATH, [
      committed("INCOMPLETE"),
      problem(429, "RATE_LIMITED", { headers: { "Retry-After": "10" } }),
      committed("COMPLETED"),
    ]);
    const { result } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance(3_000);
    expect(result.current.retryWaitSeconds).toBe(10);
    await advance(9_999);
    expect(received).toHaveLength(2);
    await advance(1);

    expect(intervalsOf(received)).toEqual([3_000, 10_000]);
    expect(result.current.isCompleted).toBe(true);
  });

  it("画面を離れると自動の再送を止め、保存した確定要求は残す", async () => {
    const received = commitRoute(TRANSFER_PATH, [committed("INCOMPLETE")]);
    const { result, unmount } = renderCommit();

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();
    unmount();
    await advance(60_000);

    expect(received).toHaveLength(1);
    expect(storedOperations()).toHaveLength(1);
  });

  it("画面を離れて止めた確定は、失敗として知らせない", async () => {
    commitRoute(TRANSFER_PATH, [committed("INCOMPLETE")]);
    const onFailed = vi.fn();
    const { result, unmount } = renderCommit({ onFailed });

    act(() => result.current.commit({ body: { amount: "10" } }));
    await advance();
    unmount();
    await advance(60_000);

    expect(onFailed).not.toHaveBeenCalled();
  });
});

describe("未完了の確定要求の再開", () => {
  /**
   * 保存した、JSONの確定の未完了の確定要求の例。
   * `ageMs`は、保存してから今までの時間とする。
   */
  const transfer = ({
    userId = "u1",
    idempotencyKey,
    path = TRANSFER_PATH,
    ageMs = HOUR_MS,
  }: {
    userId?: string;
    idempotencyKey: string;
    path?: string;
    ageMs?: number;
  }): IncompleteOperation => ({
    userId,
    operationId: "createTransfer",
    path,
    idempotencyKey,
    body: { amount: idempotencyKey },
    createdAt: new Date(Date.now() - ageMs).toISOString(),
  });

  /**
   * 保存した、CSVの確定の未完了の確定要求の例。
   */
  const csvTransfer = (ageMs: number): IncompleteOperation => ({
    userId: "u1",
    operationId: "importTransfersCsv",
    path: CSV_PATH,
    idempotencyKey: "csv-key",
    csv: { validationHash: "c".repeat(64), rowCount: 2 },
    createdAt: new Date(Date.now() - ageMs).toISOString(),
  });

  /**
   * 未完了の確定要求を保存しておく。
   */
  function store(operations: IncompleteOperation[]) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(operations));
  }

  it("同じ画面を開くと、同じユーザーIDの確定要求だけを同じキーと本文で1回だけ再送する", async () => {
    const othersOperation = transfer({ userId: "u2", idempotencyKey: "key-of-u2" });
    store([othersOperation, transfer({ idempotencyKey: "key-of-u1" })]);
    const received = commitRoute(TRANSFER_PATH, [committed("COMPLETED")]);

    renderCommit({ userId: "u1" });
    await advance();

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      idempotencyKey: "key-of-u1",
      body: { amount: "key-of-u1" },
    });
    expect(storedOperations()).toEqual([othersOperation]);
  });

  it("同じ操作と経路の確定要求のうち、最も古いものを再開する", async () => {
    store([
      transfer({ idempotencyKey: "other-path", path: "/me/exchanges", ageMs: 3 * HOUR_MS }),
      transfer({ idempotencyKey: "older", ageMs: 2 * HOUR_MS }),
      transfer({ idempotencyKey: "newer", ageMs: HOUR_MS }),
    ]);
    const received = commitRoute(TRANSFER_PATH, [committed("COMPLETED")]);

    renderCommit();
    await advance();

    expect(received.map(({ idempotencyKey }) => idempotencyKey)).toEqual(["older"]);
  });

  it("保存から24時間以内のJSONの確定要求だけを再開し、過ぎたものは送らずに消す", async () => {
    store([
      transfer({ idempotencyKey: "expired", ageMs: DAY_MS }),
      transfer({ userId: "u2", idempotencyKey: "expired-of-u2", ageMs: DAY_MS }),
      transfer({ idempotencyKey: "in-time", ageMs: DAY_MS - 1 }),
    ]);
    const received = commitRoute(TRANSFER_PATH, [committed("COMPLETED")]);

    renderCommit();
    await advance();

    expect(received.map(({ idempotencyKey }) => idempotencyKey)).toEqual(["in-time"]);
    expect(storedOperations()).toEqual([]);
  });

  it("CSVの確定は、時間によらず、ファイルを選び直すまで送らず、選び直したら同じキーで再送する", async () => {
    store([csvTransfer(2 * DAY_MS)]);
    const received = commitRoute(CSV_PATH, [committed("COMPLETED")]);
    const { result } = renderCommit({ path: CSV_PATH });
    await advance();
    expect(result.current.pendingCsv).toEqual({ validationHash: "c".repeat(64), rowCount: 2 });
    expect(received).toHaveLength(0);

    const file = new File(["recipient,amount\nu2,10\nu3,20\n"], "transfers.csv");
    act(() =>
      result.current.commit({ csv: { file, validationHash: "c".repeat(64), rowCount: 2 } }),
    );
    await advance();

    expect(received).toHaveLength(1);
    expect(received[0]?.idempotencyKey).toBe("csv-key");
    expect(received[0]?.form?.get("validationHash")).toBe("c".repeat(64));
    expect(await (received[0]!.form!.get("file") as File).text()).toBe(await file.text());
    expect(result.current.pendingCsv).toBeNull();
  });

  it("CSVの確定の再開で違うファイルを選ぶと、保存した確定要求を残し、選び直しを待つ", async () => {
    store([csvTransfer(HOUR_MS)]);
    const received = commitRoute(CSV_PATH, [
      problem(409, "IDEMPOTENCY_KEY_REUSED"),
      committed("COMPLETED"),
    ]);
    const { result } = renderCommit({ path: CSV_PATH });
    await advance();
    const pending = result.current.pendingCsv!;

    act(() => result.current.commit({ csv: { file: new File(["x"], "wrong.csv"), ...pending } }));
    await advance();

    expect(result.current.pendingCsv).toEqual(pending);
    expect(storedOperations()).toHaveLength(1);
    act(() => result.current.commit({ csv: { file: new File(["y"], "right.csv"), ...pending } }));
    await advance();
    expect(received.map(({ idempotencyKey }) => idempotencyKey)).toEqual(["csv-key", "csv-key"]);
  });

  it("CSVの確定の再開を取りやめると、送らずに保存した確定要求を消す", async () => {
    store([csvTransfer(HOUR_MS)]);
    const received = commitRoute(CSV_PATH, [committed("COMPLETED")]);
    const { result } = renderCommit({ path: CSV_PATH });
    await advance();

    act(() => result.current.discardPending());

    expect(result.current.pendingCsv).toBeNull();
    expect(storedOperations()).toEqual([]);
    expect(received).toHaveLength(0);
  });
});
