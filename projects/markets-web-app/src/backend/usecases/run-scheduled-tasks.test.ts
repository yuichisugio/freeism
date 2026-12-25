import { describe, expect, it } from "vite-plus/test";

import type { ExpiredRecordRepository } from "./ports/expired-record-repository.ts";
import type { LogEntry } from "./ports/logger.ts";
import { runScheduledTasks } from "./run-scheduled-tasks.ts";

/**
 * 5分ごとの処理の、件数の上限と、一部が失敗したときの続行を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */

/** 残っている期限切れの行の数。`null`の種類の削除は失敗する。 */
interface ExpiredRows {
  idempotencyResults: number | null;
  verifications: number | null;
  sessions: number | null;
}

/** 起こす対象と期限切れの行を持つ、メモリ上の保存先で実行する。 */
async function run({
  dueIds = [],
  failingIds = [],
  expired = {},
}: {
  /** `null`なら、検索が失敗する。 */
  dueIds?: string[] | null;
  failingIds?: string[];
  expired?: Partial<ExpiredRows>;
}) {
  const rows: ExpiredRows = { idempotencyResults: 0, verifications: 0, sessions: 0, ...expired };
  let deletions = 0;
  const deleteFrom =
    (kind: keyof ExpiredRows): ExpiredRecordRepository["deleteSessions"] =>
    async (_now, limit) => {
      deletions += 1;
      const remaining = rows[kind];
      if (remaining === null) throw new Error("D1_ERROR");
      const deleted = Math.min(remaining, limit);
      rows[kind] = remaining - deleted;
      return deleted;
    };
  const wokenIds: string[] = [];
  const logs: LogEntry[] = [];
  await runScheduledTasks({
    dueAuctions: {
      findDueIds: async (_now, limit) => {
        if (!dueIds) throw new Error("D1_ERROR");
        return dueIds.slice(0, limit);
      },
    },
    auctionRooms: {
      wake: async (auctionId) => {
        if (failingIds.includes(auctionId)) throw new Error("Durable Object reset");
        wokenIds.push(auctionId);
      },
    },
    expiredRecords: {
      deleteIdempotencyResults: deleteFrom("idempotencyResults"),
      deleteVerifications: deleteFrom("verifications"),
      deleteSessions: deleteFrom("sessions"),
    },
    logger: { log: (entry) => logs.push(entry) },
  });
  return { wokenIds, logs, rows, deletions };
}

describe("runScheduledTasks", () => {
  it("起こせないオークションがあっても残りを起こし、失敗をオークションIDとともに残す", async () => {
    const { wokenIds, logs } = await run({ dueIds: ["a", "b", "c"], failingIds: ["b"] });
    expect(wokenIds).toEqual(["a", "c"]);
    expect(logs).toMatchObject([{ level: "error", outcome: "FAILED", correlationId: "b" }]);
  });

  it("検索や1つの削除が失敗しても、ほかの処理を最後まで行う", async () => {
    const { rows, logs } = await run({
      dueIds: null,
      expired: { idempotencyResults: null, verifications: null, sessions: 1 },
    });
    expect(rows.sessions).toBe(0);
    expect(new Set(logs.map(({ operation }) => operation)).size).toBe(3);
    expect(logs).toHaveLength(3);
  });

  it("期限切れが大量に残っていても、削除を合計20回で止め、どの種類も1回は削除する", async () => {
    const { rows, deletions } = await run({
      expired: { idempotencyResults: 1e6, verifications: 1e6, sessions: 1e6 },
    });
    expect(deletions).toBe(20);
    expect(Math.max(...Object.values(rows))).toBeLessThan(1e6);
  });

  it("検証値だけが大量にある間は、残りの回数を検証値の削除に使う", async () => {
    const few = await run({ expired: { verifications: 1e6, sessions: 1e6 } });
    const many = await run({ expired: { verifications: 1e6, sessions: 0 } });
    expect(many.rows.verifications).toBeLessThan(few.rows.verifications!);
  });
});
