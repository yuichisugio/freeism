/** 相互評価と、受けた評価の文言。 */
const ja = {
  title: "評価",
  stars: (rating: number) => `星${rating}`,
  received: "受けた評価",
  notReceived: "評価はまだありません。",
  review: "評価する",
  reviewOf: (name: string) => `${name}を評価する`,
  yourRating: "あなたの評価",
  ratingRequired: "星を選んでください。",
  comment: "コメント（任意）",
  commentField: "コメント",
  save: "評価を保存",
  saved: "評価を保存しました。",
};

const en = {
  title: "Reviews",
  stars: (rating: number) => (rating === 1 ? "1 star" : `${rating} stars`),
  received: "Review received",
  notReceived: "No reviews yet.",
  review: "Review",
  reviewOf: (name: string) => `Review ${name}`,
  yourRating: "Your rating",
  ratingRequired: "Choose a rating.",
  comment: "Comment (optional)",
  commentField: "Comment",
  save: "Save review",
  saved: "Your review was saved.",
} satisfies typeof ja;

export const reviewMessages = { ja, en };
