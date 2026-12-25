/** 複数の画面で使う部品の文言。 */
const ja = {
  loading: "読み込み中",
  loadFailed: "読み込めませんでした。",
  close: "閉じる",
  cancel: "やめる",
  back: "戻る",
  discard: {
    title: "入力を破棄しますか",
    description: "保存していない入力と確認中の内容は破棄されます。",
    confirm: "破棄して続ける",
  },
  review: {
    title: "内容の確認",
    changed:
      "確認した後に内容が変わったため、最新の内容を表示しました。もう一度確かめてから確定してください。",
    mayBeAccepted:
      "確定が受け付けられている場合があります。内容を変えずに確定し直せば、二重には受け付けません。",
    backToInput: "入力に戻る",
    confirm: "確定する",
  },
  pagination: {
    label: "ページの移動",
    previous: "前のページ",
    next: "次のページ",
    current: (page: string) => `${page}ページ目`,
  },
  provisionalUser: "仮ユーザー",
  auctionStatuses: {
    SCHEDULED: "開始前",
    OPEN: "開催中",
    CLOSING: "終了",
    CANCELLED: "取消",
  },
  remaining: {
    untilStart: (duration: string) => `開始まで${duration}`,
    untilEnd: (duration: string) => `残り${duration}`,
    ended: "終了",
    cancelled: "取消",
    waitingBuyNow: "即時購入の結果を待っています",
    days: (count: number) => `${count}日`,
    hours: (count: number) => `${count}時間`,
    minutes: (count: number) => `${count}分`,
    lessThanMinute: "1分未満",
  },
  auctionCard: {
    quantity: (quantity: string) => `${quantity}個`,
    hasBuyNow: "即決あり",
    hasNoBuyNow: "即決なし",
  },
};

const en = {
  loading: "Loading",
  loadFailed: "Could not load.",
  close: "Close",
  cancel: "Cancel",
  back: "Back",
  discard: {
    title: "Discard your input?",
    description: "Unsaved input and the details you are reviewing will be discarded.",
    confirm: "Discard and continue",
  },
  review: {
    title: "Review",
    changed:
      "The details changed after you reviewed them, so the latest are shown. Review them again before confirming.",
    mayBeAccepted:
      "It may already have been accepted. If you confirm again without changing anything, it will not be accepted twice.",
    backToInput: "Back to input",
    confirm: "Confirm",
  },
  pagination: {
    label: "Pages",
    previous: "Previous page",
    next: "Next page",
    current: (page: string) => `Page ${page}`,
  },
  provisionalUser: "Provisional user",
  auctionStatuses: {
    SCHEDULED: "Not started",
    OPEN: "Open",
    CLOSING: "Ended",
    CANCELLED: "Cancelled",
  },
  remaining: {
    untilStart: (duration: string) => `Starts in ${duration}`,
    untilEnd: (duration: string) => `${duration} left`,
    ended: "Ended",
    cancelled: "Cancelled",
    waitingBuyNow: "Waiting for the result of a buy-now purchase",
    days: (count: number) => `${count}d `,
    hours: (count: number) => `${count}h `,
    minutes: (count: number) => `${count}m `,
    lessThanMinute: "less than 1m",
  },
  auctionCard: {
    quantity: (quantity: string) => `Quantity ${quantity}`,
    hasBuyNow: "Buy now available",
    hasNoBuyNow: "No buy now",
  },
} satisfies typeof ja;

export const commonMessages = { ja, en };
