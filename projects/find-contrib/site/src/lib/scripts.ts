/** 日本語と英語の組。 */
export interface Text {
  ja: string;
  en: string;
}

/**
 * src/{フォルダ}/script.jsonの形。
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md script.json
 * @see ./scripts.test.ts
 */
export interface Script {
  /** 算出か発見。サイトには算出だけを載せる。 */
  kind: "score" | "find";
  target: "people" | "oss";
  name: Text;
  /** 一覧に出す、使う記録。 */
  summary: Text;
  /** 評価軸の名前。発見のスクリプトにはない。 */
  axis?: Text;
  tools: string[];
  /** Pointsに登録するCSVを出すか。 */
  pointsCsv: boolean;
  /** AIが利用者に最初に聞くこと。 */
  ask: Text;
  steps: { name: Text; command: string }[];
  /** AIが点を説明するための、式と重みの要約。 */
  rules: Text[];
}
