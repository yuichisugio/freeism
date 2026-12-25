import type { GoUsage } from "./types.ts";

/**
 * go.modのrequireを読み、モジュールごとに直接か間接かを返す。
 * @see ./go-direct.test.ts
 */
export function parseGoMod(text: string): Map<string, "direct" | "indirect"> {
  const requirements = new Map<string, "direct" | "indirect">();

  // 1行のrequireと、括弧で囲んだrequireの中身を取り出す。
  for (const [, block, single] of text.matchAll(/^require\s*(?:\(([\s\S]*?)^\s*\)|(.*))/gm)) {
    for (const line of (block ?? single ?? "").split("\n")) {
      const [, name, comment] = line.match(/^\s*([^\s/]\S*)\s+v\S+(.*)/) ?? [];
      if (name) requirements.set(name, /\/\/\s*indirect\b/.test(comment ?? "") ? "indirect" : "direct");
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
