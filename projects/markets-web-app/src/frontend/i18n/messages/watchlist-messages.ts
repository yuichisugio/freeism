/** ウォッチリストの文言。 */
const ja = {
  watch: (title: string) => `「${title}」をウォッチリストに入れる`,
};

const en = {
  watch: (title: string) => `Add “${title}” to the watchlist`,
} satisfies typeof ja;

export const watchlistMessages = { ja, en };
