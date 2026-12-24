/** 出品履歴・入札履歴・決済履歴の一覧の文言。 */
const ja = {
  tabs: "履歴の種類",
  created: (count: string) => `${count}件を出品しました。`,
  noCreatedAuctions: "出品したオークションはありません。",
  noBidAuctions: "入札したオークションはありません。",
  noSettlements: "精算はありません。",
  myBid: "自分の入札",
};

const en = {
  tabs: "Type of history",
  created: (count: string) => `Auctions created: ${count}`,
  noCreatedAuctions: "You have not created any auctions.",
  noBidAuctions: "You have not bid on any auctions.",
  noSettlements: "You have no settlements.",
  myBid: "Your bid",
} satisfies typeof ja;

export const historyMessages = { ja, en };
