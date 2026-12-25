/** ヘッダー・メニュー・フッターと、エラーの画面の文言。 */
const ja = {
  siteNavigation: "サイト内の移動",
  skipToContent: "本文へ移動",
  openMenu: "メニューを開く",
  closeMenu: "メニューを閉じる",
  home: "ホーム",
  searchAuctions: "オークションを探す",
  createAuction: "出品",
  histories: "履歴",
  createdHistory: "出品履歴",
  bidHistory: "入札履歴",
  settlementHistory: "決済履歴",
  watchlist: "ウォッチリスト",
  claimVerification: "落札証明の検証",
  settings: "設定",
  docs: "ドキュメント",
  notifications: (unread: number) => (unread ? `通知（未読${unread}件）` : "通知"),
  help: "ヘルプ",
  terms: "利用規約",
  privacy: "プライバシーポリシー",
  licenses: "OSSライセンス",
  notFound: {
    title: "ページが見つかりません",
    description: "URLが正しいか確かめてください。",
  },
  unexpectedError: {
    title: "画面を表示できませんでした",
    description: "時間をおいて、ページを再読み込みしてください。",
  },
  reload: "再読み込み",
  backToHome: "ホームへ戻る",
};

const en = {
  siteNavigation: "Site navigation",
  skipToContent: "Skip to content",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  home: "Home",
  searchAuctions: "Find auctions",
  createAuction: "Sell",
  histories: "History",
  createdHistory: "Your auctions",
  bidHistory: "Your bids",
  settlementHistory: "Your settlements",
  watchlist: "Watchlist",
  claimVerification: "Verify a winning claim",
  settings: "Settings",
  docs: "Docs",
  notifications: (unread: number) =>
    unread ? `Notifications (${unread} unread)` : "Notifications",
  help: "Help",
  terms: "Terms of Service",
  privacy: "Privacy Policy",
  licenses: "Open-source licenses",
  notFound: {
    title: "Page not found",
    description: "Check that the URL is correct.",
  },
  unexpectedError: {
    title: "Could not show this page",
    description: "Wait a while, then reload the page.",
  },
  reload: "Reload",
  backToHome: "Back to home",
} satisfies typeof ja;

export const layoutMessages = { ja, en };
