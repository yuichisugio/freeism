import { describe, expect, it, vi } from "vite-plus/test";

import type {
  IdempotencyResult,
  IdempotencyScope,
} from "../../domain/idempotency/idempotency-result";
import type {
  FollowUpContinuation,
  IdempotencyDependencies,
} from "../idempotency/execute-idempotently";
import type { LogWriter } from "../ports/log-writer";
import { UsecaseError } from "../usecase-error";
import {
  type CommittedCsvUnit,
  commitCsvRows,
  type CsvRowCommitter,
  type PlannedCsvRow,
  takeRowsUntil,
} from "./commit-csv-rows";
import {
  type CsvCommitData,
  csvCommitResultOf,
  type CsvRow,
  type CsvRowResult,
  rowHash,
  validationHashOf,
} from "./csv-import";

/**
 * 行の入力。
 * 確認項目は`amount`とする。
 */
interface Input {
  amount: number;
}

interface Planned extends PlannedCsvRow {
  amount: number;
}

type Data = CsvCommitData<CsvRowResult & { amount: number }>;

const ROWS: CsvRow<Input>[] = [
  { row: 2, input: { amount: 10 } },
  { row: 3, input: { amount: 20 } },
  { row: 5, input: { amount: 30 } },
];

const SCOPE: IdempotencyScope = {
  owner: { userId: "user_1" },
  operation: "TRANSFER_CSV_COMMIT",
  idempotencyKey: "key_1",
};

const AUDIT = {
  environment: "test",
  requestId: "req_1",
  operation: "commitTransfersCsv",
  resourceType: "TRANSFER",
};

/**
 * 先頭の1行を1単位として確定し、確定した行と結果をメモリに保つ確定役。
 * 計画は1回、単位の確定は2回の呼び出しとして予算を使う。
 * `adjustment`を変えると、計画し直した行の確認項目が変わる。
 */
class FakeCommitter implements CsvRowCommitter<Input, Planned, CsvRowResult & { amount: number }> {
  readonly planningCalls = 1;
  readonly unitCalls = 2;
  adjustment = 0;
  readonly failingRows = new Map<number, Error>();
  readonly plannedRows: number[][] = [];
  readonly committedRows: number[] = [];

  constructor(
    private readonly store: FakeStore,
    private readonly budget: FakeBudget,
  ) {}

  async hasCommittedRows(): Promise<boolean> {
    return this.committedRows.length > 0;
  }

  async planRows(rows: readonly CsvRow<Input>[]): Promise<Planned[]> {
    this.budget.use(this.planningCalls);
    this.plannedRows.push(rows.map(({ row }) => row));
    return Promise.all(
      rows.map(async ({ row, input }) => {
        const amount = input.amount + this.adjustment;
        return { row, amount, confirmationHash: await rowHash({ amount }) };
      }),
    );
  }

  async commitUnit(
    [first, ...rest]: readonly Planned[],
    current: IdempotencyResult<Data> | null,
  ): Promise<CommittedCsvUnit<CsvRowResult & { amount: number }> | null> {
    this.budget.use(this.unitCalls);
    const failure = this.failingRows.get(first!.row);
    if (failure !== undefined) throw failure;
    const { row, amount, confirmationHash } = first!;
    const result = csvCommitResultOf(current, {
      request: { scope: SCOPE, requestHash: this.store.requestHash },
      results: [{ row, amount, confirmationHash }],
      committedAt: 1_000,
      followUpPending: false,
      inputPending: rest.length > 0,
    });
    this.committedRows.push(row);
    this.store.result = result;
    return { result, rowCount: 1 };
  }
}

/**
 * 冪等性の結果の保存先。
 */
class FakeStore {
  result: IdempotencyResult<Data> | null = null;
  constructor(readonly requestHash: string) {}
}

/**
 * 1回の要求で使えるD1の呼び出しの予算。
 */
class FakeBudget {
  constructor(public remaining: number) {}
  use(calls: number): void {
    this.remaining -= calls;
  }
}

/**
 * 確定役・保存先と、要求ごとの予算で、行順の確定を呼ぶ環境を作る。
 */
async function setUp() {
  const store = new FakeStore("r".repeat(64));
  const budget = new FakeBudget(100);
  const committer = new FakeCommitter(store, budget);
  const logWriter = { write: vi.fn(), audit: vi.fn() } satisfies LogWriter;
  const validationHash = await validationHashOf(
    await Promise.all(
      ROWS.map(async ({ row, input }) => ({ row, hash: await rowHash({ amount: input.amount }) })),
    ),
  );
  const commit = (calls: number, hash = validationHash) => {
    budget.remaining = calls;
    const idempotency: IdempotencyDependencies = {
      results: {
        findActive: async <T>() => store.result as IdempotencyResult<T> | null,
        deleteExpired: async () => {},
      },
      followUps: { budget: { remainingCalls: () => budget.remaining } } as FollowUpContinuation,
    };
    return commitCsvRows({ idempotency, logWriter }, committer, {
      rows: ROWS,
      validationHash: hash,
      request: { scope: SCOPE, requestHash: store.requestHash, now: 1_000 },
      audit: AUDIT,
    });
  };
  return { store, committer, logWriter, commit };
}

/**
 * 例外として投げられたユースケースの失敗を返す。
 */
async function rejectionOf(promise: Promise<unknown>): Promise<UsecaseError> {
  const error = await promise.then(
    () => {
      throw new Error("The commit did not fail.");
    },
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(UsecaseError);
  return error as UsecaseError;
}

/**
 * 行順に確定するCSVの共通の進め方を、偽の確定役で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#条件変更と再送
 */
describe("commitCsvRows", () => {
  it("全行を計画して検証値を照らし、行順に全行を確定する", async () => {
    const { committer, logWriter, commit } = await setUp();

    const result = await commit(100);

    expect(committer.plannedRows).toEqual([[2, 3, 5]]);
    expect(committer.committedRows).toEqual([2, 3, 5]);
    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 3,
      lastCompletedRow: 5,
      results: [
        { row: 2, amount: 10 },
        { row: 3, amount: 20 },
        { row: 5, amount: 30 },
      ],
    });
    expect(logWriter.audit).toHaveBeenCalledTimes(1);
    expect(logWriter.audit).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "SUCCESS", affectedCount: 3 }),
    );
  });

  it("予算が次の単位に足りなければ INCOMPLETE で止め、再送で残りの行だけを計画し直して続ける", async () => {
    const { committer, commit } = await setUp();

    // 計画1回と2単位の確定（各2回）に、次の単位の確定と読み直しの3回が足りない。
    const first = await commit(1 + 2 + 2 + 2);

    expect(first.data).toMatchObject({
      completion: "INCOMPLETE",
      completedRowCount: 2,
      lastCompletedRow: 3,
    });

    // 確定済みの行は保存した確認値で照らし、今の条件で計画し直さない。
    const second = await commit(100);

    expect(committer.plannedRows).toEqual([[2, 3, 5], [5]]);
    expect(committer.committedRows).toEqual([2, 3, 5]);
    expect(second.data).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 3,
      lastCompletedRow: 5,
    });
  });

  it("保存した結果が完了なら、計画も確定も監査もせずにその結果を返す", async () => {
    const { committer, logWriter, commit } = await setUp();
    await commit(100);

    const resent = await commit(100);

    expect(committer.plannedRows).toEqual([[2, 3, 5]]);
    expect(resent.data.completion).toBe("COMPLETED");
    expect(logWriter.audit).toHaveBeenCalledTimes(1);
  });

  it("確認値が変わっていれば、何も確定せずに CONFIRMATION_CHANGED とする", async () => {
    const { committer, logWriter, commit } = await setUp();
    committer.adjustment = 1;

    const error = await rejectionOf(commit(100));

    expect(error.code).toBe("CONFIRMATION_CHANGED");
    expect(error.details.lastCompletedRow).toBeUndefined();
    expect(committer.committedRows).toEqual([]);
    expect(logWriter.audit).toHaveBeenCalledTimes(1);
    expect(logWriter.audit).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "REJECTED", code: "CONFIRMATION_CHANGED" }),
    );
  });

  it("再送で残りの行の確認値が変わっていれば、確定済みの最後の行番号を付けて CONFIRMATION_CHANGED とする", async () => {
    const { committer, commit } = await setUp();
    await commit(1 + 2 + 2);
    committer.adjustment = 1;

    const error = await rejectionOf(commit(100));

    expect(error.code).toBe("CONFIRMATION_CHANGED");
    expect(error.details.lastCompletedRow).toBe(2);
  });

  it("途中の行の業務の失敗は、確定済みの行を保ち、最後の行番号を付けて投げる", async () => {
    const { committer, logWriter, commit } = await setUp();
    const failure = new UsecaseError("INSUFFICIENT_BALANCE", {
      errors: [{ row: 3, code: "INSUFFICIENT_BALANCE", message: "Reduce the amount." }],
    });
    committer.failingRows.set(3, failure);

    const error = await rejectionOf(commit(100));

    expect(error.code).toBe("INSUFFICIENT_BALANCE");
    expect(error.details).toEqual({ ...failure.details, lastCompletedRow: 2 });
    expect(committer.committedRows).toEqual([2]);
    expect(logWriter.audit).toHaveBeenCalledTimes(1);
    expect(logWriter.audit).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "REJECTED", affectedCount: 1 }),
    );

    // 失敗の原因を解消した再送は、失敗した行から続ける。
    committer.failingRows.clear();
    const resent = await commit(100);

    expect(committer.committedRows).toEqual([2, 3, 5]);
    expect(resent.data.lastCompletedRow).toBe(5);
  });

  it("途中の単位の想定外の失敗は、運用ログに残して確定済みの行までを INCOMPLETE で返す", async () => {
    const { committer, logWriter, commit } = await setUp();
    committer.failingRows.set(5, new Error("D1 failed"));

    const result = await commit(100);

    expect(result.data).toMatchObject({ completion: "INCOMPLETE", lastCompletedRow: 3 });
    expect(logWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({ level: "error", code: "INTERNAL_ERROR" }),
    );
  });

  it("結果がないのに同じキーの確定済みの行があれば、IDEMPOTENCY_KEY_REUSED とする", async () => {
    const { store, committer, commit } = await setUp();
    await commit(100);
    store.result = null;

    const error = await rejectionOf(commit(100));

    expect(error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(committer.plannedRows).toEqual([[2, 3, 5]]);
  });
});

/**
 * 確定の単位の取り出しを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
describe("takeRowsUntil", () => {
  it("閉じる条件を満たす行まで、満たす行がなければ100行までを1単位にする", () => {
    const rows = Array.from({ length: 250 }, (_, index) => index);

    const closing = takeRowsUntil(rows, (row) => row === 3);
    const first = takeRowsUntil(rows);
    const last = takeRowsUntil(rows.slice(200));

    expect(closing.unit).toEqual([0, 1, 2, 3]);
    expect(closing.rest[0]).toBe(4);
    expect(first.unit).toHaveLength(100);
    expect(first.rest[0]).toBe(100);
    expect(last).toEqual({ unit: rows.slice(200), rest: [] });
  });

  it("101行目以降の行は、閉じる条件を満たしても見ない", () => {
    const rows = Array.from({ length: 150 }, (_, index) => index);

    const { unit } = takeRowsUntil(rows, (row) => row === 120);

    expect(unit).toHaveLength(100);
  });
});
