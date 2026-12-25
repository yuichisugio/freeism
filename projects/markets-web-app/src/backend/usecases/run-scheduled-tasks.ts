import type { AuctionRooms } from "./ports/auction-rooms.ts";
import type { DueAuctionRepository } from "./ports/due-auction-repository.ts";
import type { ExpiredRecordRepository } from "./ports/expired-record-repository.ts";
import type { Logger } from "./ports/logger.ts";

/**
 * 1回の実行で起こすAuctionRoomの件数の上限。
 * 残りは次回の実行で起こす。
 */
const MAX_WOKEN_AUCTIONS = 100;

/**
 * 1回の削除で消す行の上限。
 * D1の書き込みは、消した行と索引の数だけ数えられる。
 */
const MAX_ROWS_PER_DELETION = 100;

/** 1回の実行で行う削除の回数の上限。 */
const MAX_DELETIONS = 20;

interface ScheduledTaskDependencies {
  dueAuctions: DueAuctionRepository;
  auctionRooms: Pick<AuctionRooms, "wake">;
  expiredRecords: ExpiredRecordRepository;
  logger: Logger;
}

/**
 * 5分ごとに、通知を取りこぼしたAuctionRoomを起こし、期限の切れた記録を消す。
 * 一部が失敗しても残りを続け、失敗はログに残して次回の実行に任せる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export async function runScheduledTasks({
  dueAuctions,
  auctionRooms,
  expiredRecords,
  logger,
}: ScheduledTaskDependencies): Promise<void> {
  const now = new Date();
  // 同じ実行のログを照合するためのID。
  const requestId = `cron_${crypto.randomUUID()}`;

  /** 処理を行い、失敗したらログに残して`undefined`を返す。 */
  const attempt = async <Result>(
    operation: string,
    task: () => Promise<Result>,
    auctionId?: string,
  ): Promise<Result | undefined> => {
    const startedAt = Date.now();
    try {
      return await task();
    } catch (error) {
      logger.log({
        level: "error",
        event: "SCHEDULED_TASK",
        requestId,
        correlationId: auctionId,
        operation,
        outcome: "FAILED",
        durationMs: Date.now() - startedAt,
        error,
      });
      return undefined;
    }
  };

  const wakeDueAuctions = async () => {
    const auctionIds = await attempt("findDueAuctions", () =>
      dueAuctions.findDueIds(now, MAX_WOKEN_AUCTIONS),
    );
    await Promise.all(
      (auctionIds ?? []).map((auctionId) =>
        attempt("wakeAuction", () => auctionRooms.wake(auctionId), auctionId),
      ),
    );
  };

  const deleteExpiredRecords = async () => {
    await attempt("deleteIdempotencyResults", () =>
      expiredRecords.deleteIdempotencyResults(now, MAX_ROWS_PER_DELETION),
    );
    // 上限まで消した種類には残りがあるため、列の後ろへ戻して交互に続ける。
    const pending: ("deleteVerifications" | "deleteSessions")[] = [
      "deleteVerifications",
      "deleteSessions",
    ];
    for (let deletions = 1; deletions < MAX_DELETIONS; deletions += 1) {
      const operation = pending.shift();
      if (!operation) break;
      const deletedRows = await attempt(operation, () =>
        expiredRecords[operation](now, MAX_ROWS_PER_DELETION),
      );
      if (deletedRows === MAX_ROWS_PER_DELETION) pending.push(operation);
    }
  };

  await Promise.all([wakeDueAuctions(), deleteExpiredRecords()]);
}
