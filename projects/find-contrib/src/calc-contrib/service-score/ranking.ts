/**
 * ドメインをサービスにまとめ、利用者の多い順に並べる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの点」
 * @see ./ranking.test.ts
 */
import { hash } from "node:crypto";

import { CommandError } from "../../infra/common/command.ts";
import type { Domain } from "../../infra/service-ranking/source.ts";

/** 公表された利用者数。 */
export type PublishedUsers = {
  /** サービスの名前。 */
  name: string;
  users: number;
  /** 月間、登録者などの、数の種類と時期。 */
  type: string;
  source: string;
};

/** 手作業で作った表。 */
export type Lists = {
  /** 人が使うサービスではないドメイン。 */
  infraDomains: Set<string>;
  /** 同じサービスの別のドメインから、主なドメインへの対応。 */
  aliases: Map<string, string>;
  /** ドメインごとの、公表された利用者数。 */
  publishedUsers: Map<string, PublishedUsers>;
};

/** 順位の付け方の設定。 */
export type RankingConfig = {
  /** 残す件数。 */
  limit: number;
  /** Radarにないドメインに当てる区切り。 */
  outsideRadar: number;
  /** Radarだけにあるドメインのうち、一覧に入れる最初の区切り。 */
  radarOnlyFrom: number;
  /** 公表された利用者数がusers以上なら、並べ替えの値をvalueまで引き上げる。多い順に書く。 */
  raises: { users: number; value: number }[];
  /** 利用者ごとに別のホストになる、配信基盤のドメイン。 */
  hostingDomains: string[];
};

/** 順位の根拠。 */
export type Basis = "both" | "crux" | "crux_suffix" | "radar";

/** 順位を付けたサービス。順位は、fromからtoまでのどれか。 */
export type RankedService = {
  from: number;
  to: number;
  domain: string;
  basis: Basis;
  radar: number | null;
  crux: number | null;
  /** 公表された利用者数で、順位を引き上げたか。 */
  isRaised: boolean;
  /** まとめた別のドメイン。 */
  otherDomains: string[];
};

/** 並べ替えの値の付いたドメイン。値が小さいほど上になる。 */
type ScoredDomain = Domain & { value: number; basis: Basis };

/** Radarだけにあるドメインを、必ず末尾に置くために足す値。 */
const RADAR_ONLY_OFFSET = 1e9;

/** 会社が同じでも、同じサービスとはみなさない、一般的な先頭の名前。 */
const GENERIC_NAMES = ["www", "api", "cdn"];

const parentOf = (domain: string) => domain.slice(domain.indexOf(".") + 1);

/** 文字コードの順に比べる。 */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// --------------------------------------------------
// 並べ替えの値
// --------------------------------------------------

/** 数の並びの中央値を返す。 */
function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.ceil(middle) - 1]! + sorted[Math.floor(middle)]!) / 2;
}

/** ドメインに並べ替えの値を付け、一覧に入れないドメインを除く。 */
function scoreDomains(
  domains: Domain[],
  infraDomains: Set<string>,
  { outsideRadar, radarOnlyFrom, hostingDomains }: RankingConfig,
): Map<string, ScoredDomain> {
  const suffixes = new Set(domains.filter((one) => one.isSuffix).map((one) => one.domain));

  // CrUXの区切りごとに、Radarの区切りを集める。
  const radarOf = new Map<number, number[]>();
  for (const { domain, radar, crux } of domains) {
    if (crux === null || infraDomains.has(domain) || suffixes.has(parentOf(domain))) continue;
    const values = radarOf.get(crux);
    if (values) values.push(radar ?? outsideRadar);
    else radarOf.set(crux, [radar ?? outsideRadar]);
  }
  const typicalRadar = new Map([...radarOf].map(([crux, values]) => [crux, median(values)]));

  const scored = new Map<string, ScoredDomain>();
  for (const one of domains) {
    const { domain, radar, crux, isSuffix } = one;
    const parent = parentOf(domain);
    if (isSuffix || infraDomains.has(domain) || hostingDomains.includes(parent)) continue;
    const add = (basis: Basis, value: number) => scored.set(domain, { ...one, basis, value });
    if (crux === null) {
      if (radar! >= radarOnlyFrom) add("radar", RADAR_ONLY_OFFSET + radar!);
    } else if (radar !== null) {
      add("both", Math.sqrt(radar * crux));
    } else if (suffixes.has(parent)) {
      add("crux_suffix", Math.sqrt((typicalRadar.get(crux) ?? outsideRadar) * crux));
    } else {
      add("crux", Math.sqrt(outsideRadar * crux));
    }
  }
  return scored;
}

// --------------------------------------------------
// 同じサービスのまとめ
// --------------------------------------------------

/**
 * 同じサービスのドメインをまとめる。
 * 対応表にあるものと、所有会社と先頭の名前がどちらも同じものを、同じサービスとみなす。
 */
function groupDomains(
  scored: Map<string, ScoredDomain>,
  aliases: Map<string, string>,
): Map<string, ScoredDomain[]> {
  const mains = new Set(aliases.values());
  const groups = new Map<string, ScoredDomain[]>();
  for (const one of scored.values()) {
    const { domain, owner } = one;
    const name = domain.split(".")[0]!;
    let key = aliases.get(domain) ?? domain;
    const isInTable = key !== domain || mains.has(domain);
    if (!isInTable && owner && name.length > 2 && !GENERIC_NAMES.includes(name)) {
      // ドメインと重ならないように、改行でつなぐ。
      key = `${owner}\n${name}`;
    }
    const group = groups.get(key);
    if (group) group.push(one);
    else groups.set(key, [one]);
  }
  return groups;
}

/** いちばん小さい数を返す。すべてnullなら、nullを返す。 */
const minimum = (values: (number | null)[]) =>
  values.reduce((min, value) => (min === null || (value !== null && value < min) ? value : min));

/** まとめたドメインを、1つのサービスにする。 */
function toService(
  key: string,
  group: ScoredDomain[],
  publishedUsers: Lists["publishedUsers"],
  raises: RankingConfig["raises"],
) {
  const best = group.reduce((a, b) => {
    const order =
      a.value - b.value || a.domain.length - b.domain.length || compareText(a.domain, b.domain);
    return order <= 0 ? a : b;
  });
  const names = group.map(({ domain }) => domain).toSorted(compareText);
  const main = names.includes(key) ? key : best.domain;
  const domain = publishedUsers.has(main)
    ? main
    : (names.find((name) => publishedUsers.has(name)) ?? main);

  const users = publishedUsers.get(domain)?.users ?? 0;
  const raise = raises.find((one) => users >= one.users);
  const isRaised = raise !== undefined && best.value > raise.value + 0.01;
  return {
    domain,
    users,
    // 同じ順位かを値で比べるため、計算の誤差を落とす。
    value: Math.round((isRaised ? raise.value : best.value) * 1000) / 1000,
    // 末尾のドメインは、打ち切りが名前の順に偏らないように、ハッシュの順に並べる。
    order: best.basis === "radar" ? hash("md5", domain) : domain,
    basis: best.basis,
    radar: minimum(group.map(({ radar }) => radar)),
    crux: minimum(group.map(({ crux }) => crux)),
    isRaised,
    otherDomains: names.filter((name) => name !== domain),
  };
}

// --------------------------------------------------
// 順位
// --------------------------------------------------

/**
 * ドメインをサービスにまとめて並べ、順位の幅を付けて、上からlimit件を返す。
 * 公表された利用者数のドメインが入らなければ、名前を示すエラーを投げる。
 */
export function rankServices(
  domains: Domain[],
  { infraDomains, aliases, publishedUsers }: Lists,
  config: RankingConfig,
): RankedService[] {
  const groups = groupDomains(scoreDomains(domains, infraDomains, config), aliases);
  const services = [...groups]
    .map(([key, group]) => toService(key, group, publishedUsers, config.raises))
    .sort((a, b) => a.value - b.value || b.users - a.users || compareText(a.order, b.order))
    .slice(0, config.limit);

  const listed = new Set(services.map(({ domain }) => domain));
  const missing = [...publishedUsers.keys()].filter((domain) => !listed.has(domain));
  if (missing.length > 0) {
    throw new CommandError(
      `公表された利用者数のドメインが、一覧にありません: ${missing.join("、")}\n` +
        "書き間違いのほか、infra-domains.txtにあるものと、Radarだけで上位にあるものも入りません。",
    );
  }

  const ranked: RankedService[] = [];
  for (let start = 0; start < services.length;) {
    let end = start;
    while (services[end + 1]?.value === services[start]!.value) end++;
    for (const { value: _, users: __, order: ___, ...service } of services.slice(start, end + 1)) {
      ranked.push({ from: start + 1, to: end + 1, ...service });
    }
    start = end + 1;
  }
  return ranked;
}
