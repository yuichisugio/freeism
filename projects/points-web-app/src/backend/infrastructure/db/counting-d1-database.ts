import { D1_CALL_LIMIT_PER_WORKER_INVOCATION } from "../../domain/distribution/distribution-limits";
import type { D1CallBudget } from "../../usecases/ports/d1-call-budget";

/**
 * D1のバインディングを包み、WorkerからD1への呼び出しを数えるD1。
 * 文の実行（`run`・`all`・`first`・`raw`）、`batch()`、`exec()`をそれぞれ1回と数え、文を作る・値を結び付けるだけでは数えない。
 * 要求とCron Triggersの起動ごとに作り、その実行の予算の判定に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#d1の一括書き込み制約
 * @see ./counting-d1-database.worker.test.ts
 */
export class CountingD1Database implements D1Database {
  #callCount = 0;

  constructor(private readonly db: D1Database) {}

  /**
   * これまでに数えた呼び出しの回数。
   */
  get callCount(): number {
    return this.#callCount;
  }

  prepare(query: string): D1PreparedStatement {
    return new CountingD1PreparedStatement(this.db.prepare(query), this.#count);
  }

  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    this.#count();
    // 本来のbatchは、バインディングが作った文だけを受け付けるため、包んだ文を外す。
    return this.db.batch<T>(
      statements.map((statement) =>
        statement instanceof CountingD1PreparedStatement ? statement.statement : statement,
      ),
    );
  }

  exec(query: string): Promise<D1ExecResult> {
    this.#count();
    return this.db.exec(query);
  }

  /**
   * Pointsはセッションを使わない。
   * セッションの呼び出しを数え漏らさないよう、呼ばれたら失敗させる。
   */
  withSession(): D1DatabaseSession {
    throw new Error("D1 sessions are not counted.");
  }

  dump(): Promise<ArrayBuffer> {
    this.#count();
    return this.db.dump();
  }

  readonly #count = (): void => {
    this.#callCount += 1;
  };
}

/**
 * WorkerのバインディングのD1を、呼び出しを数えるD1へ替えた環境を返す。
 * 配信入口が、要求とCron Triggersの起動ごとに使う。
 * Better Authのインスタンスはisolateの最初の要求の環境で作って使い回すため、2件目以降の要求の認証の呼び出しは数えない。
 * その分は、1回のWorkerの実行の上限（40回）と無料枠の上限（50回）の差で受ける。
 */
export function withCountedD1(env: Env): Env {
  return { ...env, DB: new CountingD1Database(env.DB) };
}

/**
 * 呼び出しを数えるD1から、その実行の予算を作る。
 * 上限は、指定しなければ1回のWorkerの実行のD1の呼び出しの上限とする。
 * 数えていないD1を渡すのは配信入口の組み立ての誤りのため、失敗させる。
 */
export function d1CallBudgetOf(
  db: D1Database,
  limit = D1_CALL_LIMIT_PER_WORKER_INVOCATION,
): D1CallBudget {
  if (!(db instanceof CountingD1Database)) throw new Error("D1 calls are not counted.");
  return { remainingCalls: () => limit - db.callCount };
}

// --------------------------------------------------

/**
 * 実行を数える文。
 * 値を結び付けた文も、同じ数え方で包む。
 */
class CountingD1PreparedStatement implements D1PreparedStatement {
  constructor(
    readonly statement: D1PreparedStatement,
    private readonly count: () => void,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new CountingD1PreparedStatement(this.statement.bind(...values), this.count);
  }

  first<T = unknown>(colName: string): Promise<T | null>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  first<T>(colName?: string): Promise<T | null> {
    this.count();
    return colName === undefined ? this.statement.first<T>() : this.statement.first<T>(colName);
  }

  run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.count();
    return this.statement.run<T>();
  }

  all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.count();
    return this.statement.all<T>();
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<[string[], ...T[]] | T[]> {
    this.count();
    return options?.columnNames === true
      ? this.statement.raw<T>({ columnNames: true })
      : this.statement.raw<T>();
  }
}
