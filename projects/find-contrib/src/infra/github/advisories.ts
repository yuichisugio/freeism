/**
 * 公開された脆弱性の報告を、すべて集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「脆弱性」
 * @see https://docs.github.com/en/rest/security-advisories/global-advisories
 * @see ./advisories.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { upsert } from "../common/database.ts";
import {
  checkFailures,
  finishRound,
  printSummary,
  runUnits,
  startRound,
  unreadNamed,
} from "../common/units.ts";
import { saveUser } from "./store.ts";

const FIRST_PAGE = "https://api.github.com/advisories?type=reviewed&per_page=100&sort=published";

/** 報告のうち、使う項目。 */
export type Advisory = {
  ghsa_id: string;
  published_at: string;
  withdrawn_at: string | null;
  repository_advisory_url: string | null;
  source_code_location: string | null;
  /** 削除されたアカウントは、userがnullになる。 */
  credits: { user: { login: string; id: number; type: string } | null; type: string }[] | null;
};

/** 使う項目だけを残す。 */
const pick = (advisory: Advisory): Advisory => ({
  ghsa_id: advisory.ghsa_id,
  published_at: advisory.published_at,
  withdrawn_at: advisory.withdrawn_at,
  repository_advisory_url: advisory.repository_advisory_url,
  source_code_location: advisory.source_code_location,
  credits: advisory.credits,
});

/** 続きのページをたどって、すべての報告を返す。 */
async function readAdvisories(client: Client): Promise<Advisory[]> {
  const advisories: Advisory[] = [];
  let url: string | undefined = FIRST_PAGE;
  while (url) {
    const { body, headers }: { body: Advisory[]; headers: Headers } =
      await client.page<Advisory[]>(url);
    advisories.push(...body.map(pick));
    url = /<([^>]+)>; rel="next"/.exec(headers.get("link") ?? "")?.[1];
  }
  return advisories;
}

/**
 * 対象のリポジトリの名前を返す。
 * GitHubのURLがなければ、nullを返す。
 */
function repositoryName(advisory: Advisory): string | null {
  const url = advisory.repository_advisory_url ?? advisory.source_code_location ?? "";
  const pattern =
    /^https?:\/\/(?:api\.github\.com\/repos|(?:www\.)?github\.com)\/([^/]+\/[^/?#]+)/i;
  return pattern.exec(url)?.[1]?.replace(/\.git$/i, "") ?? null;
}

/**
 * すべての報告を、読んだものに入れ替える。
 * トランザクションの中で呼ぶ。
 */
function saveAdvisories(db: DatabaseSync, advisories: Advisory[]): void {
  db.exec("DELETE FROM advisories; DELETE FROM advisory_credits;");
  for (const advisory of advisories) {
    upsert(db, "advisories", {
      id: advisory.ghsa_id,
      repository_name: repositoryName(advisory),
      published_at: advisory.published_at,
      withdrawn_at: advisory.withdrawn_at,
    });
    for (const { user, type: role } of advisory.credits ?? []) {
      if (!user) continue;
      saveUser(db, { databaseId: user.id, login: user.login, __typename: user.type });
      upsert(db, "advisory_credits", { advisory_id: advisory.ghsa_id, user_id: user.id, role });
    }
  }
}

/**
 * 公開された脆弱性の報告を、すべて集める。
 * 今月に読み終えていれば、refreshBeforeより前に読んだときだけ読み直す。
 */
export async function crawlAdvisories({
  db,
  client,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const round = startRound(db, now(), refreshBefore);
  const failed = await runUnits(db, {
    label: "GitHubの脆弱性の報告",
    unread: unreadNamed(db, "advisories", ["all"], round),
    concurrency: 1,
    now,
    fetch: () => readAdvisories(client),
    save: (_unit, advisories) => {
      saveAdvisories(db, advisories);
      return "done";
    },
  });
  checkFailures(failed);
  finishRound(db, round, now());
  printSummary(db, "GitHub", { label: "脆弱性の報告", table: "advisories" });
}
