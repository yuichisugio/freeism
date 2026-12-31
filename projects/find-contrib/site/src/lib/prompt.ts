import { speaker, type Locale } from "./locale.ts";
import { siteScripts, type Script } from "./scripts.ts";

/** スクリプトを選ぶところから始める、共通の手順。 */
export const commonSteps: Script["steps"] = [
  {
    name: { ja: "取得する", en: "Get the code" },
    command: "git clone https://github.com/yuichisugio/freeism.git",
  },
  { name: { ja: "フォルダを開く", en: "Open the folder" }, command: "cd freeism/projects/find-contrib" },
  { name: { ja: "道具を入れる", en: "Install the tools" }, command: "brew install node gh jq" },
  { name: { ja: "ログインする", en: "Log in" }, command: "gh auth login" },
  { name: { ja: "スクリプトを選ぶ", en: "Choose a script" }, command: "ls src src/calc-contrib" },
];

/**
 * AIに貼ると、取得から計算と説明までを頼める文を作る。
 * スクリプトを渡さないと、選ぶところから頼む。
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md 使い方
 * @see ./scripts.test.ts
 */
export function promptOf(script: Script | null, locale: Locale): string {
  const say = speaker(locale);
  const list = (items: string[]) => items.map((item) => `${say("・", "- ")}${item}`).join("\n");
  const steps = (script?.steps ?? commonSteps).map(({ name, command }) =>
    say(`${name.ja}：${command}`, `${name.en}: ${command}`),
  );
  if (!script) {
    steps.push(
      say(
        "選んだスクリプトのフォルダにある説明（document.md）のとおりに計算する",
        "Calculate by following the instructions (document.md) in the folder of the chosen script",
      ),
    );
  }

  const request = script
    ? say(
        `OSSへの貢献度を算出するスクリプト集「find-contrib」の「${script.name.ja}」で、点を計算してください。`,
        `Use “${script.name.en}” in find-contrib, a collection of scripts that score contributions to OSS, to calculate points.`,
      )
    : say(
        "OSSへの貢献度を算出するスクリプト集「find-contrib」で、点を計算してください。",
        "Use find-contrib, a collection of scripts that score contributions to OSS, to calculate points.",
      );
  const question = script
    ? say(`最初に、${script.ask.ja}を私に聞いてください。`, `First, ask me for ${script.ask.en}.`)
    : `${say(
        "最初に、次のどれを計算するかと、評価する対象を私に聞いてください。",
        "First, ask me which of these to calculate and what to evaluate.",
      )}\n${list(
        siteScripts.map(({ name, summary }) =>
          say(`${name.ja}（${summary.ja}）`, `${name.en} (${summary.en})`),
        ),
      )}`;
  const promises = [
    say(
      "コマンドの中の名前や日付は、私の答えに置き換える",
      "Replace the names and dates in the commands with my answers",
    ),
    say("道具を入れる前に、私に確認する", "Ask me before installing any tools"),
    say("ログインが必要なら、私に頼む", "Ask me to log in when it is needed"),
    say(
      "Mac以外では、その環境に合うコマンドに置き換える",
      "On anything other than a Mac, use commands that suit the environment",
    ),
  ];
  const endings = [
    say(
      "点の高い順に、名前と点を表にする",
      "Make a table of names and points, highest first",
    ),
    say(
      "1位は、何をして何点になったかを、計算と一緒に説明する",
      "Explain what the top entry did and how its points were calculated",
    ),
    ...(script?.pointsCsv
      ? [say("Pointsに登録するCSVの場所を伝える", "Tell me where the CSV for Points is")]
      : []),
    say(
      "失敗したら、結果を作らずに、エラーの内容を伝える",
      "If something fails, tell me the error instead of making up a result",
    ),
  ];

  return [
    request,
    question,
    `${say("手順", "Steps")}\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`,
    `${say("守ること", "Rules")}\n${list(promises)}`,
    ...(script
      ? [`${say("点の決まり", "How points are decided")}\n${list(script.rules.map((rule) => rule[locale]))}`]
      : []),
    `${say("終わったら", "When finished")}\n${list(endings)}`,
  ].join("\n\n");
}
