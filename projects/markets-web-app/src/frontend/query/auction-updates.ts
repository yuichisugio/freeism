import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type * as v from "valibot";

import type { auctionEventSchema } from "../../shared/contracts/auction-events.ts";
import type { AuctionDetail, Bid } from "../../shared/contracts/auctions.ts";
import type { DataResponse, PageResponse } from "../../shared/contracts/responses.ts";
import { normalizeAmount } from "../../shared/utils/amount.ts";
import {
  applyBidToRanking,
  calculateCurrentPriceTickCount,
} from "../../shared/utils/bid-ranking.ts";
import { toPriceTickCount } from "../../shared/utils/price.ts";
import { apiPath } from "../api/api-client.ts";
import { auctionQuery, bidsQuery } from "./auction.ts";

type AuctionEvent = v.InferOutput<typeof auctionEventSchema>;

/** 接続し直すまでの待ち時間。続けて失敗するたびに2倍にし、上限で止める。 */
const FIRST_RECONNECT_DELAY_MILLISECONDS = 1_000;
const MAX_RECONNECT_DELAY_MILLISECONDS = 30_000;

/**
 * オークションの変更を購読し、取得済みの現在の状態と入札履歴へ反映する。
 * 接続が開くたびに、切れていた間の変更を取り直す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export function useAuctionUpdates(auctionId: string, isEnabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!isEnabled) return undefined;
    const updates = receiveUpdates(queryClient, auctionId);
    const closeSocket = keepSocketOpen(
      apiPath`/api/v1/auctions/${auctionId}/events`,
      updates.reload,
      updates.receive,
    );
    return () => {
      closeSocket();
      updates.stop();
    };
  }, [queryClient, auctionId, isEnabled]);
}

// --------------------------------------------------
// 接続
// --------------------------------------------------

/** 閉じられたら接続し直す。戻り値の関数を呼ぶと、接続を終える。 */
function keepSocketOpen(
  path: string,
  onOpen: () => void,
  onEvent: (event: AuctionEvent) => void,
): () => void {
  const url = new URL(path, location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const closing = new AbortController();
  const { signal } = closing;
  let socket: WebSocket;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failureCount = 0;

  const handleOpen = () => {
    failureCount = 0;
    onOpen();
  };
  const handleClose = () => {
    const delay = Math.min(
      FIRST_RECONNECT_DELAY_MILLISECONDS * 2 ** failureCount,
      MAX_RECONNECT_DELAY_MILLISECONDS,
    );
    failureCount += 1;
    // 配信元の更新で一斉に切れた画面が、同時に接続し直さないようにずらす。
    timer = setTimeout(connect, delay * (0.5 + Math.random() / 2));
  };
  const connect = () => {
    socket = new WebSocket(url);
    socket.addEventListener("open", handleOpen, { signal });
    socket.addEventListener("message", ({ data }) => onEvent(JSON.parse(data)), { signal });
    socket.addEventListener("close", handleClose, { signal });
  };
  connect();
  return () => {
    closing.abort();
    clearTimeout(timer);
    socket.close();
  };
}

// --------------------------------------------------
// 反映
// --------------------------------------------------

/**
 * 届いた変更を、取得済みの内容へ反映する。
 * 取得の間は溜めておき、現在の状態と入札履歴がそろってから、届いた順に反映する。
 */
function receiveUpdates(queryClient: QueryClient, auctionId: string) {
  const queryCache = queryClient.getQueryCache();
  const { queryKey: auctionKey } = auctionQuery(auctionId);
  const { queryKey: firstBidsKey } = bidsQuery(auctionId);
  const allBidsKey = firstBidsKey.slice(0, -1);
  let waiting: AuctionEvent[] = [];
  /** 変更を反映した、最後の状態。取得した状態と見分けるために持つ。 */
  let updated: DataResponse<AuctionDetail> | undefined;
  /** 最後に取得した`version`。これ以下の変更は、取得した状態に含まれている。 */
  let fetchedVersion = 0;
  /** 取り直す前に、途中の取得を取りやめているか。 */
  let isCancelling = false;

  /** 表示中の、現在の状態と入札履歴の取得の状態。 */
  const findStates = () =>
    [auctionKey, allBidsKey].flatMap((queryKey) =>
      queryCache.findAll({ queryKey, type: "active" }).map(({ state }) => state),
    );
  const isFetching = () => findStates().some(({ fetchStatus }) => fetchStatus === "fetching");
  const hasFailed = () => findStates().some(({ status }) => status === "error");
  /** 現在の状態と入札履歴を取り直す。 */
  const reload = async () => {
    isCancelling = true;
    // 初めての取得の途中では、取り直しがその取得で済まされるため、先に取りやめる。
    await queryClient.cancelQueries({ queryKey: auctionKey });
    await queryClient.cancelQueries({ queryKey: allBidsKey });
    void queryClient.invalidateQueries({ queryKey: auctionKey });
    void queryClient.invalidateQueries({ queryKey: allBidsKey });
    isCancelling = false;
  };

  const applyWaiting = () => {
    while (waiting.length > 0 && !isCancelling && !isFetching()) {
      const current = queryClient.getQueryData(auctionKey)!;
      const event = waiting[0]!;
      if (hasFailed() || event.version > current.data.version + 1) {
        void reload();
        return;
      }
      waiting.shift();
      if (event.data.eventType === "BID") {
        const { eventType: _, ...bid } = event.data;
        addToHistory({ ...bid, bidAt: event.occurredAt });
      }
      if (current !== updated) fetchedVersion = current.data.version;
      if (event.version > fetchedVersion) {
        updated = queryClient.setQueryData(auctionKey, {
          ...current,
          data: applyEvent(current.data, event),
        });
      }
    }
  };
  const addToHistory = (bid: Bid) => {
    // 古くなった1ページ目は、次に開いたときに取り直す。
    if (!queryClient.getQueryState(firstBidsKey)?.isInvalidated) {
      queryClient.setQueryData(firstBidsKey, (page) => page && addBid(page, bid));
    }
    // ほかのページは内容が1件ずれるため、次に開いたときに取り直す。
    void queryClient.invalidateQueries({
      queryKey: allBidsKey,
      refetchType: "none",
      predicate: ({ queryKey }) => (queryKey.at(-1) as { page: number }).page !== 1,
    });
  };

  // 自分が反映した変更（`manual`）では動かさず、取得を終えたときだけ動かす。
  const stop = queryCache.subscribe((notice) => {
    if (notice.type !== "updated") return;
    const { action } = notice;
    if (action.type === "error") {
      // 取り直しに失敗したら、次の変更が届いたときに取り直す。
      if (hasFailed()) waiting = [];
    } else if (action.type === "success" && !action.manual) {
      applyWaiting();
    }
  });

  return {
    reload: () => void reload(),
    receive: (event: AuctionEvent) => {
      waiting.push(event);
      applyWaiting();
    },
    stop,
  };
}

/** 変更を、オークションの現在の状態へ反映する。 */
function applyEvent(auction: AuctionDetail, { version, data }: AuctionEvent): AuctionDetail {
  switch (data.eventType) {
    case "BID": {
      const { userId, name, priceTickCount, quantity } = data;
      const bidders = applyBidToRanking(auction.bidders, {
        userId,
        name,
        priceTickCount,
        quantity,
      });
      return withCurrentPrice({ ...auction, version, bidders });
    }
    case "QUANTITY_CHANGED": {
      const { remainingQuantity, buyNowPending } = data;
      return withCurrentPrice({ ...auction, version, remainingQuantity, buyNowPending });
    }
    case "STATUS_CHANGED":
      return { ...auction, version, status: data.status };
    case "EXTENDED":
      return { ...auction, version, endsAt: data.endsAt, extensionCount: data.extensionCount };
  }
}

/** 入札と残り数量から、現在価格を求め直す。 */
function withCurrentPrice(auction: AuctionDetail): AuctionDetail {
  const { bidders, remainingQuantity, buyNowPrice, packageTick } = auction;
  const priceTickCount = calculateCurrentPriceTickCount({
    rankedBids: bidders,
    remainingQuantity,
    buyNowPriceTickCount: buyNowPrice && toPriceTickCount(buyNowPrice, packageTick),
  });
  return { ...auction, currentPrice: normalizeAmount(priceTickCount.times(packageTick)) };
}

/** 入札履歴の1ページ目へ、新しい順に入札を足す。取り直した履歴に入っている入札は足さない。 */
function addBid({ data, meta }: PageResponse<Bid>, bid: Bid): PageResponse<Bid> {
  if (data.some(({ reachedSequence }) => reachedSequence === bid.reachedSequence)) {
    return { data, meta };
  }
  const bids = [bid, ...data].sort((a, b) => b.reachedSequence - a.reachedSequence);
  return {
    data: bids.slice(0, meta.pageSize),
    meta: { ...meta, hasNext: meta.hasNext || bids.length > meta.pageSize },
  };
}
