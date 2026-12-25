import type {
  AuctionRooms,
  BidRequest,
  BuyNowRequest,
} from "../../usecases/ports/auction-rooms.ts";
import type { Logger } from "../../usecases/ports/logger.ts";
import { UseCaseError } from "../../usecases/use-case-error.ts";
import type { AuctionRoom, CommandResult } from "./auction-room.ts";

/** AuctionRoomを、オークションIDを名前とするDurable Objectとして呼び出す。 */
export class AuctionRoomClient implements AuctionRooms {
  readonly #namespace: DurableObjectNamespace<AuctionRoom>;
  readonly #logger: Logger;

  /** 設定から生成した型はクラスを持たないため、ここでだけ`AuctionRoom`の型にする。 */
  constructor(namespace: Env["AUCTION_ROOMS"], logger: Logger) {
    this.#namespace = namespace as unknown as DurableObjectNamespace<AuctionRoom>;
    this.#logger = logger;
  }

  async placeBid(request: BidRequest) {
    return unwrap(await this.#namespace.getByName(request.auctionId).placeBid(request));
  }

  async buyAuction(request: BuyNowRequest) {
    return unwrap(await this.#namespace.getByName(request.auctionId).buyAuction(request));
  }

  async deleteAutoBid(request: { auctionId: string; userId: string }) {
    unwrap(await this.#namespace.getByName(request.auctionId).deleteAutoBid(request));
  }

  async cancelOpenAuction(auctionId: string) {
    return unwrap(await this.#namespace.getByName(auctionId).cancelOpenAuction());
  }

  async wake(auctionId: string) {
    await this.#namespace.getByName(auctionId).wake();
  }

  async connect(auctionId: string, request: Request) {
    return this.#namespace.getByName(auctionId).fetch(request);
  }

  notifyScheduled(auctionId: string) {
    return this.#notify(auctionId, (room) => room.wake());
  }

  notifyCancelled(auctionId: string) {
    return this.#notify(auctionId, (room) => room.announceCancellation());
  }

  /** 確定した変更をAuctionRoomへ知らせ、失敗はログにだけ残す。 */
  async #notify(
    auctionId: string,
    notify: (room: DurableObjectStub<AuctionRoom>) => Promise<void>,
  ) {
    try {
      await notify(this.#namespace.getByName(auctionId));
    } catch (error) {
      this.#logger.log({
        level: "warn",
        event: "AUCTION_ROOM_NOTIFICATION",
        correlationId: auctionId,
        outcome: "FAILED",
        error,
      });
    }
  }
}

// --------------------------------------------------

/** AuctionRoomが戻り値で返した業務の拒否を、`UseCaseError`へ戻す。 */
function unwrap<Data>(result: CommandResult<Data>): Data {
  if (result.outcome === "REJECTED") throw new UseCaseError(result.code, result.details);
  return result.data;
}
