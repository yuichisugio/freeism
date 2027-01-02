/** @see ./ranking.ts */
import { describe, expect, it } from "vite-plus/test";

import type { Domain } from "../../infra/service-ranking/source.ts";
import config from "./config.json" with { type: "json" };
import { type Lists, rankServices } from "./ranking.ts";

const domain = (
  name: string,
  radar: number | null,
  crux: number | null,
  owner?: string,
): Domain => ({
  domain: name,
  radar,
  crux,
  isSuffix: false,
  owner: owner ?? null,
});

/** 順位を付ける。手作業の表は、指定しなければ空にする。 */
const rank = (domains: Domain[], lists: Partial<Lists> = {}, limit = 100) =>
  rankServices(
    domains,
    { infraDomains: new Set(), aliases: new Map(), publishedUsers: new Map(), ...lists },
    { ...config.ranking, limit },
  );

/** 順位の幅とドメインだけにする。 */
const spans = (services: ReturnType<typeof rank>) =>
  services.map(({ domain, from, to }) => [domain, from, to]);

describe("rankServices", () => {
  it("2つの区切りの幾何平均の小さい順に並べ、同じ値には同じ幅を付ける", () => {
    const services = rank([
      domain("c.com", 1000, 5000),
      domain("b.com", 5000, 1000),
      domain("a.com", 200, 1000),
      domain("d.com", null, 1000),
      domain("e.com", 200_000, null),
    ]);
    expect(spans(services)).toEqual([
      ["a.com", 1, 1],
      ["b.com", 2, 3],
      ["c.com", 2, 3],
      ["d.com", 4, 4],
      ["e.com", 5, 5],
    ]);
    expect(services.map(({ basis }) => basis)).toEqual(["both", "both", "both", "crux", "radar"]);
  });

  it("Radarだけにある20万位より上のドメインと、通信用のドメインを入れない", () => {
    const services = rank(
      [
        domain("only-radar.com", 100_000, null),
        domain("ads.com", 200, 1000),
        domain("d111.cloudfront.net", 200, 1000),
        domain("site.com", 200, 1000),
      ],
      { infraDomains: new Set(["ads.com"]) },
    );
    expect(spans(services)).toEqual([["site.com", 1, 1]]);
  });

  it("Radarがまとめたサフィックスの下のサイトには、同じCrUXの区切りの中央値を当てる", () => {
    const services = rank([
      { ...domain("ne.jp", 200, null), isSuffix: true },
      domain("alice.ne.jp", null, 1000),
      domain("a.com", 500, 1000),
      domain("b.com", 2000, 1000),
      domain("c.com", null, 1000),
    ]);
    expect(spans(services)).toEqual([
      ["a.com", 1, 1],
      // 500、2000、1,500,000の中央値の2000になり、b.comと並ぶ。
      ["alice.ne.jp", 2, 3],
      ["b.com", 2, 3],
      ["c.com", 4, 4],
    ]);
    expect(services[1]).toMatchObject({ basis: "crux_suffix", radar: null, crux: 1000 });
  });

  it("対応表のドメインと、所有会社と先頭の名前が同じドメインを、1行にまとめる", () => {
    const services = rank(
      [
        domain("google.co.jp", 1000, 1000, "Google LLC"),
        domain("google.com", 200, 5000, "Google LLC"),
        domain("google.net", 200, 1000, "別の会社"),
        domain("x.com", 500, 5000),
        domain("twitter.com", 200, 1000),
      ],
      { aliases: new Map([["twitter.com", "x.com"]]) },
    );
    expect(services.map(({ domain, otherDomains }) => [domain, otherDomains])).toEqual([
      ["google.net", []],
      ["x.com", ["twitter.com"]],
      // 値が同じなら、短い名前を代表にする。
      ["google.com", ["google.co.jp"]],
    ]);
    // 区切りは、まとめたドメインの中でいちばんよいものにする。
    expect(services[2]).toMatchObject({ radar: 200, crux: 1000 });
  });

  it("先頭の名前が短いか一般的なら、所有会社が同じでもまとめない", () => {
    const services = rank([
      domain("t1.com", 200, 1000, "A社"),
      domain("t1.net", 200, 1000, "A社"),
      domain("api.com", 200, 1000, "A社"),
      domain("api.net", 200, 1000, "A社"),
    ]);
    expect(services).toHaveLength(4);
  });

  it("公表された利用者数が多いのに低く出るサービスを引き上げ、幅の中で先に並べる", () => {
    const users = (count: number) => ({ name: "", users: count, type: "", source: "" });
    const services = rank(
      [
        domain("a-top.com", 200, 1000),
        domain("messenger.com", 2000, 5000),
        domain("signal.com", 1000, 100_000),
        domain("small.com", 5000, 5000),
        domain("viber.com", 200, 5000),
      ],
      {
        publishedUsers: new Map([
          ["messenger.com", users(1_300_000_000)],
          ["signal.com", users(100_000_000)],
          ["small.com", users(49_999_999)],
          ["viber.com", users(260_000_000)],
        ]),
      },
    );
    expect(services.map(({ domain, from, to, isRaised }) => [domain, from, to, isRaised])).toEqual([
      ["messenger.com", 1, 2, true],
      ["a-top.com", 1, 2, false],
      // すでに引き上げる値と同じなので、印を付けない。
      ["viber.com", 3, 4, false],
      ["signal.com", 3, 4, true],
      ["small.com", 5, 5, false],
    ]);
  });

  it("公表された利用者数のドメインを、まとめた行の代表にする", () => {
    const services = rank(
      [domain("threads.net", 200, 1000, "Meta"), domain("threads.com", 2000, 1000, "Meta")],
      {
        publishedUsers: new Map([
          ["threads.com", { name: "Threads", users: 1, type: "", source: "" }],
        ]),
      },
    );
    expect(services).toMatchObject([{ domain: "threads.com", otherDomains: ["threads.net"] }]);
  });

  it("上限の件数で切り、幅も残った行の中で数える", () => {
    const domains = ["a.com", "b.com", "c.com"].map((name) => domain(name, 200, 1000));
    expect(spans(rank(domains, {}, 2))).toEqual([
      ["a.com", 1, 2],
      ["b.com", 1, 2],
    ]);
  });

  it("公表された利用者数のドメインが一覧になければ、名前を示す", () => {
    const publishedUsers = new Map([["typo.com", { name: "", users: 1, type: "", source: "" }]]);
    expect(() => rank([domain("a.com", 200, 1000)], { publishedUsers })).toThrow("typo.com");
  });
});
