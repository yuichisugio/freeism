/** コピーのボタンの文言。 */
const ja = {
  copied: "コピーしました。",
  failed: "コピーできませんでした。ブラウザで、クリップボードの利用を許可してください。",
};

const en = {
  copied: "Copied.",
  failed: "Could not copy. Allow clipboard access in your browser.",
} satisfies typeof ja;

export const copyMessages = { ja, en };
