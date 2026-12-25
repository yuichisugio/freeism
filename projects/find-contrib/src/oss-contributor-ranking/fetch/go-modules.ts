import { parseGoMod } from "../core/go-direct.ts";
import type { GoUsage } from "../core/types.ts";
import { requireBody, StatusError, type Client } from "./client.ts";

/** 標本を引く時刻を決める乱数の種。 */
export const GO_SEED = 1;
/** 標本に集めるモジュールの最小の件数。 */
export const GO_MODULE_COUNT = 10_000;
/** 標本を引く時刻の範囲の始まり。 */
const SAMPLE_START = Date.parse("2022-06-01T00:00:00Z");
/** 一度に引く一覧のページ数。 */
const PAGES_PER_ROUND = 10;

type GoModule = { path: string; version: string };

/** 同じ種からは同じ並びになる、0以上1未満の乱数を作る（mulberry32）。 */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** 指定した時刻より後に公開されたモジュールの一覧を、1ページ取る。 */
async function fetchIndexPage(client: Client, since: Date): Promise<GoModule[]> {
  const url = `https://index.golang.org/index?limit=60&since=${since.toISOString()}`;
  const lines = requireBody(url, await client.text(url)).split("\n").filter(Boolean);
  return lines.map((line) => {
    const { Path, Version } = JSON.parse(line) as { Path: string; Version: string };
    return { path: Path, version: Version };
  });
}

/** proxy.golang.orgのパスにするために、大文字を「!」と小文字にする。 */
const escapeUpperCase = (text: string) => text.replace(/[A-Z]/g, (letter) => `!${letter.toLowerCase()}`);

/**
 * モジュールのgo.modを取る。
 * 公開が終わったものと、悪意があると判定されて配布を拒まれるもの（403）は、nullを返す。
 */
async function fetchGoMod(client: Client, { path, version }: GoModule): Promise<string | null> {
  const url = `https://proxy.golang.org/${escapeUpperCase(path)}/@v/${escapeUpperCase(version)}.mod`;
  try {
    const result = await client.text(url);
    return result.status === 200 ? result.body : null;
  } catch (error) {
    const { cause } = error as Error;
    if (cause instanceof StatusError && cause.status === 403) return null;
    throw error;
  }
}

/**
 * 無作為な時刻のモジュールを集め、go.modから直接と間接の利用数を数える。
 * 戻り値のmodulesは、go.modを読めたcount件以上のモジュール。
 * missingは、go.modが配布されないので標本から外した件数。
 * @see ../../../docs/specification/v0.2/main.ja.md Goの直接利用の補正
 * @see ./go-modules.test.ts
 */
export async function sampleGoModules(
  client: Client,
  { seed, until, count }: { seed: number; until: Date; count: number },
): Promise<{ modules: GoModule[]; usage: GoUsage; missing: number }> {
  const random = seededRandom(seed);
  const randomTime = () => new Date(SAMPLE_START + random() * (until.getTime() - SAMPLE_START));

  const seen = new Set<string>();
  const modules: GoModule[] = [];
  const usage = new Map<string, GoUsage[string]>();
  let missing = 0;

  while (modules.length < count) {
    // 応答の届いた順に左右されないように、時刻を引いた順に並べてから重複を除く。
    const times = Array.from({ length: PAGES_PER_ROUND }, randomTime);
    const pages = await Promise.all(times.map((time) => fetchIndexPage(client, time)));
    const fresh = pages.flat().filter(({ path }) => {
      const prefix = path.split("/").slice(0, 3).join("/");
      if (seen.has(prefix)) return false;
      seen.add(prefix);
      return true;
    });

    const goMods = await Promise.all(fresh.map((module) => fetchGoMod(client, module)));
    // すべて拒まれたまま集め続けないように、1件も読めなければ止める。
    if (fresh.length > 0 && goMods.every((goMod) => goMod === null)) {
      throw new Error(`proxy.golang.orgから、${fresh.length}件のうちgo.modを1件も読めませんでした`);
    }
    for (const [index, goMod] of goMods.entries()) {
      if (goMod === null) {
        missing++;
        continue;
      }
      modules.push(fresh[index]!);
      for (const [name, kind] of parseGoMod(goMod)) {
        const counts = usage.get(name) ?? { direct: 0, indirect: 0 };
        counts[kind]++;
        usage.set(name, counts);
      }
    }
  }

  return { modules, usage: Object.fromEntries(usage), missing };
}
