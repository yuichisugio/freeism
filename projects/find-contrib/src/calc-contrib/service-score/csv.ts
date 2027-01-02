/**
 * services.csvを作る。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの点」
 * @see ./evaluate.test.ts
 */
import { textField } from "../../infra/common/csv.ts";
import type { ScoredService } from "./evaluate.ts";

const HEADER =
  "rank_from,rank_to,domain,name,points,users,users_basis,basis,radar,crux,is_raised,other_domains,users_type,users_source\n";

/**
 * 見出しと、1行に1つのサービスを、順に返す。
 * 点は、小数第1位まで表示する。
 */
export function* servicesCsv(services: ScoredService[]): Generator<string> {
  yield HEADER;
  for (const service of services) {
    const row = [
      service.from,
      service.to,
      service.domain,
      textField(service.name),
      service.points.toFixed(1),
      service.users,
      service.usersBasis,
      service.basis,
      service.radar ?? "",
      service.crux ?? "",
      service.isRaised,
      service.otherDomains.join(" "),
      textField(service.usersType),
      textField(service.usersSource),
    ];
    yield `${row.join(",")}\n`;
  }
}
