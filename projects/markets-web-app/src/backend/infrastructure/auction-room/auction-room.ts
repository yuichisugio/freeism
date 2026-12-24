import { DurableObject } from "cloudflare:workers";

import { findNextTransitionTime } from "../../domain/auction-status.ts";
import { advanceAuction } from "../../usecases/auction-room/advance-auction.ts";
import { cancelOpenAuction } from "../../usecases/auction-room/cancel-open-auction.ts";
import { deleteAutoBid } from "../../usecases/auction-room/delete-auto-bid.ts";
import { placeBid } from "../../usecases/auction-room/place-bid.ts";
import type { AuctionRoomRepository } from "../../usecases/ports/auction-room-repository.ts";
import type { BidRequest } from "../../usecases/ports/auction-rooms.ts";
import type { IdempotencyResultRepository } from "../../usecases/ports/idempotency-result-repository.ts";
import type { Logger } from "../../usecases/ports/logger.ts";
import type { Metrics } from "../../usecases/ports/metrics.ts";
import { UseCaseError } from "../../usecases/use-case-error.ts";
import { AuctionSubscribers } from "./auction-subscribers.ts";

/** 正常な終了を表すWebSocketの終了コード。 */
const NORMAL_CLOSURE = 1000;

/** AuctionRoomの中で使う、外側の実装。 */
export interface AuctionRoomDependencies {
  rooms: AuctionRoomRepository;
  idempotencyResults: IdempotencyResultRepository;
  logger: Logger;
  metrics: Metrics;
}

/**
 * コマンドの結果。
 * RPCで投げた例外は、呼び出し側で元のクラスとして見分けられないため、業務の拒否を戻り値で返す。
 */
export type CommandResult<Data> =
  | { outcome: "SUCCEEDED"; data: Data }
  | { outcome: "REJECTED"; code: UseCaseError["code"]; details: UseCaseError["details"] };

/**
 * 1つのオークションの入札・取消・開始・終了を、1件ずつ順番に処理するDurable Object。
 * 名前はオークションIDとする。
 * オークションの状態はメモリに持たず、コマンドごとにD1から読むため、確定に失敗しても、次のコマンドはD1の現在の状態から判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export class AuctionRoom extends DurableObject<Env> {
  readonly #auctionId: string;
  readonly #dependencies: AuctionRoomDependencies & { publisher: AuctionSubscribers };
  /** 待ち行列の最後の処理。 */
  #lastTask: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env, dependencies: AuctionRoomDependencies) {
    super(ctx, env);
    this.#auctionId = ctx.id.name!;
    this.#dependencies = { ...dependencies, publisher: new AuctionSubscribers(ctx) };
  }

  placeBid(request: BidRequest) {
    return this.#execute("placeBid", () => placeBid(this.#dependencies, request));
  }

  deleteAutoBid(request: { auctionId: string; userId: string }) {
    return this.#execute("deleteAutoBid", () => deleteAutoBid(this.#dependencies, request));
  }

  cancelOpenAuction() {
    return this.#execute("cancelAuction", () =>
      cancelOpenAuction(this.#dependencies, this.#auctionId),
    );
  }

  /** 期限の来た状態の変更を進め、D1の現在の状態からアラームを設定し直す。 */
  wake(): Promise<void> {
    return this.#enqueue("wakeAuctionRoom", async () => {
      await advanceAuction(this.#dependencies, this.#auctionId);
      await this.#resetAlarm();
    });
  }

  /** AuctionRoomの外で確定した取消を購読者へ配信し、アラームを消す。 */
  announceCancellation(): Promise<void> {
    return this.#enqueue("announceCancellation", async () => {
      const { version } = await this.#dependencies.rooms.get(this.#auctionId);
      this.#dependencies.publisher.publish({
        auctionId: this.#auctionId,
        version,
        occurredAt: new Date(),
        events: [{ eventType: "STATUS_CHANGED", status: "CANCELLED" }],
      });
      await this.#resetAlarm();
    });
  }

  /**
   * 予定の時刻に、状態の変更を進める。
   * 失敗したら例外を投げて標準の再試行に任せ、再試行も尽きたら、5分ごとのCronが起こす。
   */
  override async alarm() {
    await this.wake();
  }

  /**
   * WebSocketの購読を受け付ける。
   * アラームのないオークションでは、ここで設定する。
   */
  override async fetch() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.wake();
    return this.#dependencies.publisher.accept();
  }

  override webSocketMessage(webSocket: WebSocket) {
    this.#dependencies.publisher.rejectMessage(webSocket);
  }

  /**
   * 相手が接続を閉じたら、閉じる応答を返す。
   * 応答がないと、相手には約10秒後に異常な切断として伝わる。
   */
  override webSocketClose(webSocket: WebSocket) {
    webSocket.close(NORMAL_CLOSURE);
  }

  // --------------------------------------------------

  /** コマンドを待ち行列で実行し、成功か業務の拒否を返す。 */
  #execute<Data>(operation: string, command: () => Promise<Data>): Promise<CommandResult<Data>> {
    return this.#enqueue(operation, async () => {
      const result = await settle(command());
      try {
        await this.#resetAlarm();
      } catch (error) {
        // コマンドの結果は確定しているため、失敗にしない。
        // 終了時刻は延びることしかないため、古いアラームが残っていれば、その時刻に設定し直す。
        this.#logFailure("resetAlarm", error);
      }
      return result;
    });
  }

  /**
   * 前の処理が終わってから、次の処理を始める。
   * 想定外の例外は、`message`に入力値が入るため、ここでログに残し、内容を除いた例外に替えて投げる。
   */
  #enqueue<Result>(operation: string, task: () => Promise<Result>): Promise<Result> {
    const result = this.#lastTask.then(task).catch((error: unknown) => {
      this.#logFailure(operation, error);
      throw new Error("AuctionRoom failed");
    });
    this.#lastTask = result.catch(() => undefined);
    return result;
  }

  async #resetAlarm() {
    const auction = await this.#dependencies.rooms.get(this.#auctionId);
    const wakeAt = findNextTransitionTime(auction, new Date());
    await (wakeAt ? this.ctx.storage.setAlarm(wakeAt) : this.ctx.storage.deleteAlarm());
  }

  #logFailure(operation: string, error: unknown) {
    this.#dependencies.logger.log({
      level: "error",
      event: "AUCTION_ROOM",
      correlationId: this.#auctionId,
      operation,
      outcome: "FAILED",
      error,
    });
  }
}

// --------------------------------------------------

/** 業務の拒否を、RPCで返せる値に変える。 */
async function settle<Data>(command: Promise<Data>): Promise<CommandResult<Data>> {
  try {
    return { outcome: "SUCCEEDED", data: await command };
  } catch (error) {
    if (!(error instanceof UseCaseError)) throw error;
    return { outcome: "REJECTED", code: error.code, details: error.details };
  }
}
