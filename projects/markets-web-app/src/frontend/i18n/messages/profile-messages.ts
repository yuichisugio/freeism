/** 公開プロフィールの文言。 */
const ja = {
  edit: "プロフィールを編集",
  rating: "評価",
  noRating: "評価なし",
  reviewCount: (count: string) => `${count}件`,
  blackCount: "ブラックカウント",
  blackCountTimes: (count: string) => `${count}回`,
  blackCountDescription: "落札したときに残高が足りなかった回数",
  accounts: "外部アカウント",
  noAccounts: "外部アカウントはありません。",
  verified: "Accountsで確認済み",
  declared: "本人の申告",
  unknownService: "不明なサービス",
  noName: "名前なし",
  receivedReviews: "受けた評価",
};

const en = {
  edit: "Edit profile",
  rating: "Rating",
  noRating: "No reviews",
  reviewCount: (count: string) => `Reviews: ${count}`,
  blackCount: "Black count",
  blackCountTimes: (count: string) => count,
  blackCountDescription: "Times the balance was too low when winning",
  accounts: "External accounts",
  noAccounts: "No external accounts.",
  verified: "Verified by Accounts",
  declared: "Self-declared",
  unknownService: "Unknown service",
  noName: "No name",
  receivedReviews: "Reviews received",
} satisfies typeof ja;

export const profileMessages = { ja, en };
