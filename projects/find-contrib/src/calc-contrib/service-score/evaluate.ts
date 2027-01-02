/**
 * service-ranking.dbを読んで、サービスに順位、利用者数、点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの点」
 * @see ./evaluate.test.ts
 */
import { readDomains } from "../../infra/service-ranking/source.ts";
import config from "./config.json" with { type: "json" };
import { type Lists, type RankedService, rankServices } from "./ranking.ts";
import { estimateUsers, servicePoints } from "./score.ts";

/** 利用者数と点の付いたサービス。 */
export type ScoredService = RankedService & {
  /** サービスの名前。公表された利用者数のある行だけにある。 */
  name: string;
  users: number;
  usersBasis: "published" | "estimated";
  /** 公表された利用者数の、種類と出典。 */
  usersType: string;
  usersSource: string;
  points: number;
};

/**
 * monthのサービスを、順位の順に返す。
 * 利用者数は、公表された数がなければ、順位から推定する。
 * Radarだけを根拠とし、公表された数もない行は、サービスか確かめられないため、0点にする。
 */
export function evaluateServices({
  database,
  month,
  lists,
}: {
  /** service-ranking.dbの場所。 */
  database: string;
  month: string;
  lists: Lists;
}): ScoredService[] {
  const services = rankServices(readDomains(database, month), lists, config.ranking);
  // 同じ幅の推定は1回だけ計算する。
  const spans = services.filter(({ from }, index) => from === index + 1);
  const estimates = estimateUsers(spans);
  const estimateOf = new Map(spans.map(({ from }, index) => [from, estimates[index]!]));

  return services.map((service) => {
    const published = lists.publishedUsers.get(service.domain);
    const users = published?.users ?? estimateOf.get(service.from)!;
    return {
      ...service,
      name: published?.name ?? "",
      users,
      usersBasis: published ? "published" : "estimated",
      usersType: published?.type ?? "",
      usersSource: published?.source ?? "",
      points: service.basis === "radar" && !published ? 0 : servicePoints(users),
    };
  });
}
