import type {
  AuctionEventData,
  AuctionEventPublisher,
  AuctionUpdate,
} from "../../usecases/ports/auction-event-publisher.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";

/** 受信専用の接続へ、クライアントがメッセージを送ったことを表すWebSocketの終了コード。 */
const POLICY_VIOLATION = 1008;

/**
 * 1つのオークションの画面を開いている、WebSocketの購読者。
 * Hibernation WebSocket APIで受け付け、購読者の一覧はDurable Objectの実行環境に任せる。
 * 待つ間にDurable Objectが眠っても接続は続き、起きた後もそのまま配信できる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export class AuctionSubscribers implements AuctionEventPublisher {
  readonly #state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.#state = state;
  }

  /** 購読を受け付け、接続を引き渡す`101`の応答を返す。 */
  accept(): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    this.#state.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** 出来事を1件ずつ、起きた順に全員へ送る。 */
  publish({ auctionId, version, occurredAt, events }: AuctionUpdate): void {
    const messages = events.map((event) =>
      JSON.stringify({
        type: "AUCTION_UPDATED",
        auctionId,
        version,
        occurredAt: occurredAt.toISOString(),
        data: toPublicData(event),
      }),
    );
    for (const webSocket of this.#state.getWebSockets()) {
      try {
        for (const message of messages) webSocket.send(message);
      } catch {
        // 閉じる途中の接続には送れない。画面は、つなぎ直したときに現在の状態を取り直す。
      }
    }
  }

  /** 購読専用の接続に、クライアントがメッセージを送ってきたら、接続を閉じる。 */
  rejectMessage(webSocket: WebSocket): void {
    webSocket.close(POLICY_VIOLATION, "This connection is receive-only.");
  }
}

// --------------------------------------------------

/** 配信してよい項目だけを選び、JSONにする値へ変える。 */
function toPublicData(event: AuctionEventData) {
  const { eventType } = event;
  switch (eventType) {
    case "BID": {
      const { userId, name, reachedSequence, priceTickCount, quantity, bidType } = event;
      return {
        eventType,
        userId,
        name,
        reachedSequence,
        priceTickCount: normalizeAmount(priceTickCount),
        quantity,
        bidType,
      };
    }
    case "STATUS_CHANGED":
      return { eventType, status: event.status };
    case "EXTENDED":
      return {
        eventType,
        endsAt: event.endsAt.toISOString(),
        extensionCount: event.extensionCount,
      };
    case "QUANTITY_CHANGED": {
      const { remainingQuantity, buyNowPending } = event;
      return { eventType, remainingQuantity, buyNowPending };
    }
  }
}
