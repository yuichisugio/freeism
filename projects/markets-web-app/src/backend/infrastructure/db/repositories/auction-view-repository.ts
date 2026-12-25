import {
  and,
  desc,
  eq,
  gte,
  inArray,
  lte,
  max,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import type { AuctionStatus } from "../../../domain/auction-status.ts";
import type {
  AuctionFilter,
  AuctionViewRepository,
} from "../../../usecases/ports/auction-view-repository.ts";
import { pageWindow, toPage } from "../pagination.ts";
import { auction, type PointPackageComponent } from "../schema/auction.ts";
import { account, user } from "../schema/auth.ts";
import { autoBid, bid } from "../schema/bid.ts";
import { settlement } from "../schema/settlement.ts";
import { watchlist } from "../schema/watchlist.ts";
import { currentBidRowIds, firstReachedSequence } from "./current-bids.ts";

/** 一覧に載せる、説明の要約の文字数。 */
const DESCRIPTION_SUMMARY_LENGTH = 200;

/** D1から、公開するオークションと入札を読む。 */
export class D1AuctionViewRepository implements AuctionViewRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async list({
    filter,
    page,
    viewerUserId,
  }: {
    filter: AuctionFilter;
    page: number;
    viewerUserId: string | null;
  }) {
    const { limit, offset } = pageWindow(page);
    const rows = await this.#db
      .select(auctionSummaryColumns(viewerUserId))
      .from(auction)
      .innerJoin(user, eq(user.id, auction.sellerUserId))
      .where(matchesFilter(this.#db, filter, viewerUserId))
      // 同じ日時の行も索引の順に読めるように、行の追加順で並びを決める。
      .orderBy(desc(auction.createdAt), desc(rowId(auction)))
      .limit(limit)
      .offset(offset);
    return toPage(rows.map(toAuctionSummary), page);
  }

  async listCreatedBy(userId: string, page: number) {
    const { limit, offset } = pageWindow(page);
    const rows = await this.#db
      .select(auctionSummaryColumns(userId))
      .from(auction)
      .innerJoin(user, eq(user.id, auction.sellerUserId))
      .where(eq(auction.sellerUserId, userId))
      .orderBy(desc(auction.createdAt), desc(rowId(auction)))
      .limit(limit)
      .offset(offset);
    return toPage(rows.map(toAuctionSummary), page);
  }

  async listBidBy(userId: string, page: number) {
    const { limit, offset } = pageWindow(page);
    const latestBid = this.#db
      .select({
        auctionId: bid.auctionId,
        reachedSequence: max(bid.reachedSequence).as("latest_sequence"),
      })
      .from(account)
      .innerJoin(bid, eq(bid.pointsConnectionId, account.id))
      .where(eq(account.userId, userId))
      .groupBy(bid.auctionId)
      .as("latest_bid");
    const rows = await this.#db
      .select({
        ...auctionSummaryColumns(userId),
        myBid: { priceTickCount: bid.priceTickCount, quantity: bid.quantity },
      })
      .from(latestBid)
      .innerJoin(
        bid,
        and(
          eq(bid.auctionId, latestBid.auctionId),
          eq(bid.reachedSequence, latestBid.reachedSequence),
        ),
      )
      .innerJoin(auction, eq(auction.id, bid.auctionId))
      .innerJoin(user, eq(user.id, auction.sellerUserId))
      .orderBy(desc(bid.bidAt), desc(rowId(bid)))
      .limit(limit)
      .offset(offset);
    return toPage(
      rows.map(({ pointPackageComponents, ...row }) => ({
        ...row,
        components: pointPackageComponents.map(toComponentWithUnit),
      })),
      page,
    );
  }

  async find(auctionId: string, viewerUserId: string | null) {
    // 入札と`version`がずれないように、1つの`batch()`で同じ時点の値を読む。
    // `batch()`の結果は列名で受け取るため、1つの問い合わせで同じ名前の列を2つ選ばない。
    const [[row], bidders, buyNowSettlements] = await this.#db.batch([
      this.#db
        .select({
          auctionId: auction.id,
          title: auction.title,
          description: auction.description,
          externalUrls: auction.externalUrls,
          seller: { userId: auction.sellerUserId, name: user.name },
          providerId: auction.providerId,
          status: auction.status,
          version: auction.version,
          startsAt: auction.startsAt,
          endsAt: auction.endsAt,
          extensionThresholdSeconds: auction.extensionThresholdSeconds,
          extensionDurationSeconds: auction.extensionDurationSeconds,
          maxExtensions: auction.maxExtensions,
          extensionCount: auction.extensionCount,
          packageNames: auction.packageNames,
          pointPackageComponents: auction.pointPackageComponents,
          currentPrice: auction.currentPrice,
          buyNowPriceTickCount: auction.buyNowPriceTickCount,
          quantity: auction.quantity,
          viewerAutoBidMaxTickCount: autoBid.autoBidMaxTickCount,
          isWatchedByViewer: isWatchedBy(viewerUserId),
        })
        .from(auction)
        .innerJoin(user, eq(user.id, auction.sellerUserId))
        .leftJoin(
          autoBid,
          and(eq(autoBid.auctionId, auction.id), sql`${autoBid.userId} = ${viewerUserId}`),
        )
        .where(eq(auction.id, auctionId)),
      this.#db
        .select({
          userId: user.id,
          name: user.name,
          pointsConnectionId: bid.pointsConnectionId,
          priceTickCount: bid.priceTickCount,
          quantity: bid.quantity,
          reachedSequence: firstReachedSequence(),
        })
        .from(bid)
        .innerJoin(account, eq(account.id, bid.pointsConnectionId))
        .innerJoin(user, eq(user.id, account.userId))
        .where(inArray(rowId(bid), currentBidRowIds(auctionId))),
      this.#db
        .select({
          buyerUserId: account.userId,
          pointsConnectionId: account.id,
          quantity: sql<number>`${settlement.quantity}`,
          status: settlement.status,
        })
        .from(settlement)
        .innerJoin(account, eq(account.id, settlement.pointsConnectionId))
        .where(eq(settlement.auctionId, auctionId)),
    ]);
    if (!row) return undefined;
    const { pointPackageComponents, isWatchedByViewer, ...columns } = row;
    return {
      ...columns,
      components: pointPackageComponents.map(toComponentWithUnit),
      bidders,
      buyNowSettlements,
      isWatchedByViewer: isWatchedByViewer ?? false,
    };
  }

  async listBids(auctionId: string, page: number) {
    const { limit, offset } = pageWindow(page);
    const [auctions, rows] = await this.#db.batch([
      this.#db.select({ id: auction.id }).from(auction).where(eq(auction.id, auctionId)),
      this.#db
        .select({
          userId: user.id,
          name: user.name,
          reachedSequence: bid.reachedSequence,
          priceTickCount: bid.priceTickCount,
          quantity: bid.quantity,
          bidType: bid.bidType,
          bidAt: bid.bidAt,
        })
        .from(bid)
        .innerJoin(account, eq(account.id, bid.pointsConnectionId))
        .innerJoin(user, eq(user.id, account.userId))
        .where(eq(bid.auctionId, auctionId))
        .orderBy(desc(bid.reachedSequence))
        .limit(limit)
        .offset(offset),
    ]);
    return auctions.length > 0 ? toPage(rows, page) : undefined;
  }
}

// --------------------------------------------------

/** 一覧の1件に使う列。`auction`と、出品者の`user`を結合した問い合わせで選ぶ。 */
function auctionSummaryColumns(viewerUserId: string | null) {
  return {
    auctionId: auction.id,
    title: auction.title,
    descriptionSummary: sql<
      string | null
    >`substr(${auction.description}, 1, ${DESCRIPTION_SUMMARY_LENGTH})`,
    seller: { userId: auction.sellerUserId, name: user.name },
    status: auction.status,
    startsAt: auction.startsAt,
    endsAt: auction.endsAt,
    quantity: auction.quantity,
    pointPackageComponents: auction.pointPackageComponents,
    currentPrice: auction.currentPrice,
    hasBuyNowPrice: sql`${auction.buyNowPriceTickCount} IS NOT NULL`.mapWith(Boolean),
    isWatched: isWatchedBy(viewerUserId),
  };
}

function toAuctionSummary<Row extends { pointPackageComponents: PointPackageComponent[] }>({
  pointPackageComponents,
  ...summary
}: Row) {
  return { ...summary, components: pointPackageComponents.map(toAuctionComponent) };
}

function toAuctionComponent({ evaluationCriterionId, publicName, weight }: PointPackageComponent) {
  return { evaluationCriterionId, name: publicName, weight };
}

function toComponentWithUnit(component: PointPackageComponent) {
  return { ...toAuctionComponent(component), minimumUnit: component.minimumUnit };
}

/** 閲覧者のウォッチリストにあるかを求める式。ログインしていなければ`null`とする。 */
function isWatchedBy(viewerUserId: string | null): SQL<boolean | null> {
  return viewerUserId === null
    ? sql<null>`NULL`
    : sql`EXISTS (SELECT 1 FROM ${watchlist} WHERE ${watchlist.userId} = ${viewerUserId} AND ${watchlist.auctionId} = ${auction.id})`.mapWith(
        Boolean,
      );
}

function rowId(table: SQLiteTable): SQL {
  return sql`${table}.rowid`;
}

// --------------------------------------------------

function matchesFilter(
  db: DrizzleD1Database,
  filter: AuctionFilter,
  viewerUserId: string | null,
): SQL | undefined {
  const { q, statuses, evaluationCriterionIds, currentPriceMin, currentPriceMax } = filter;
  return and(
    q === undefined
      ? undefined
      : or(
          ...[auction.title, auction.description, auction.id, user.name].map(
            (column) => sql`instr(lower(${column}), lower(${q})) > 0`,
          ),
        ),
    statuses.length > 0 ? hasStatus(statuses) : undefined,
    filter.startsFrom && gte(auction.startsAt, filter.startsFrom),
    filter.startsTo && lte(auction.startsAt, filter.startsTo),
    filter.endsFrom && gte(auction.endsAt, filter.endsFrom),
    filter.endsTo && lte(auction.endsAt, filter.endsTo),
    evaluationCriterionIds.length > 0 ? includesAnyCriterion(evaluationCriterionIds) : undefined,
    currentPriceMin &&
      sql`${amountOrder(auction.currentPrice)} >= ${amountOrder(sql.param(currentPriceMin, auction.currentPrice))}`,
    currentPriceMax &&
      sql`${amountOrder(auction.currentPrice)} <= ${amountOrder(sql.param(currentPriceMax, auction.currentPrice))}`,
    filter.watchedOnly
      ? inArray(
          auction.id,
          db
            .select({ auctionId: watchlist.auctionId })
            .from(watchlist)
            .where(sql`${watchlist.userId} = ${viewerUserId}`),
        )
      : undefined,
  );
}

/**
 * 終了したオークションは増え続けるため、状態の索引で全件を集めず、作成日時の索引で新しい順に読む。
 * 単項の`+`は、列に索引を使わせないSQLiteの書き方である。
 * ほかの状態は件数が限られるため、状態の索引で絞る。
 * @see https://www.sqlite.org/optoverview.html#disqualifying_where_clause_terms_using_unary_
 */
function hasStatus(statuses: readonly AuctionStatus[]): SQL {
  return statuses.includes("CLOSING")
    ? sql`+${auction.status} IN ${statuses}`
    : inArray(auction.status, [...statuses]);
}

/** 指定した評価軸のどれかを含むかを判定する。件数で変数の数が変わらないように、JSONで渡す。 */
function includesAnyCriterion(evaluationCriterionIds: readonly string[]): SQL {
  return sql`EXISTS (
    SELECT 1 FROM json_each(${auction.pointPackageComponents}) AS component
    WHERE component.value ->> 'evaluationCriterionId' IN (
      SELECT value FROM json_each(${JSON.stringify(evaluationCriterionIds)})
    )
  )`;
}

/**
 * 正規化した金額を、大小の順に比べるための組を作る。
 * SQLiteの数値へ変換すると約15桁を超える金額を区別できないため、整数部の桁数、文字列の順に比べる。
 */
function amountOrder(amount: SQLWrapper): SQL {
  return sql`(instr(${amount} || '.', '.'), ${amount})`;
}
