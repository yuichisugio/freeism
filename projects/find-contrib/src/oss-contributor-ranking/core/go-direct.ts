import type { GoUsage } from "./types.ts";

/**
 * go.modのrequireを読み、モジュールごとに直接か間接かを返す。
 * @see ./go-direct.test.ts
 */
export function parseGoMod(text: string): Map<string, "direct" | "indirect"> {
  const requirements = new Map<string, "direct" | "indirect">();

  /** 「名前 版 // コメント」の形なら、結果に加える。 */
  function addRequirement(line: string): void {
    const [, name, comment] = line.match(/^"?([^\s/"][^\s"]*)"?\s+v\S+(.*)/) ?? [];
    if (name) requirements.set(name, /\/\/\s*indirect\b/.test(comment ?? "") ? "indirect" : "direct");
  }

  // 第三者が書いたファイルを読むので、処理時間が行数に比例するように1行ずつ読む。
  let inBlock = false;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (inBlock && line.startsWith(")")) {
      inBlock = false;
    } else if (inBlock) {
      addRequirement(line);
    } else if (/^require\s*\(/.test(line)) {
      inBlock = true;
    } else {
      const single = line.match(/^require\s+(.*)/)?.[1];
      if (single) addRequirement(single);
    }
  }

  return requirements;
}

/**
 * 標本全体の直接の割合を一度だけ求め、直接利用数を補正する関数を返す。
 * 補正した値は四捨五入した整数にする。
 */
export function goDirectCorrector(usage: GoUsage, priorSamples: number): (count: number, name: string) => number {
  let direct = 0;
  let total = 0;
  for (const module of Object.values(usage)) {
    direct += module.direct;
    total += module.direct + module.indirect;
  }
  const overallRatio = direct / total;

  return (count, name) => {
    const sample = usage[name] ?? { direct: 0, indirect: 0 };
    const ratio = (sample.direct + priorSamples * overallRatio) / (sample.direct + sample.indirect + priorSamples);
    return Math.round(count * ratio);
  };
}

/**
 * 間接の利用を含む直接利用数に、標本から推定した直接の割合を掛ける。
 * @see ../../../docs/specification/v0.2/main.ja.md Goの直接利用の補正
 */
export function correctGoDirect(count: number, name: string, usage: GoUsage, priorSamples: number): number {
  return goDirectCorrector(usage, priorSamples)(count, name);
}
