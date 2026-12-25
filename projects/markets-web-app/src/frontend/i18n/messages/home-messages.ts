/** ホームの文言。 */
const ja = {
  introduction: {
    title: "ポイントで競り、必要な人へ届ける",
    description:
      "Freeism Marketsは、評価軸ごとのポイントで商品やサービスを出品・入札できるオークションです。",
  },
  balances: "残高",
  minimumUnit: (unit: string) => `最小単位 ${unit}`,
  suspended: "停止中",
  noBalances: "この連携には、残高のある評価軸がありません。",
  reauthorizationRequired: "残高を取得するには、再認可が必要です。",
  reauthorize: "再認可する",
  noConnections: "Pointsと連携すると、評価軸ごとの残高を表示します。",
  connect: "Pointsと連携する",
};

const en = {
  introduction: {
    title: "Bid with points, deliver to those in need",
    description:
      "Freeism Markets is an auction where you can sell and bid on goods and services with points for each evaluation criterion.",
  },
  balances: "Balances",
  minimumUnit: (unit: string) => `Minimum unit ${unit}`,
  suspended: "Suspended",
  noBalances: "This connection has no evaluation criteria with a balance.",
  reauthorizationRequired: "Authorize again to load the balances.",
  reauthorize: "Authorize again",
  noConnections: "Link Points to see your balance for each evaluation criterion.",
  connect: "Link Points",
} satisfies typeof ja;

export const homeMessages = { ja, en };
