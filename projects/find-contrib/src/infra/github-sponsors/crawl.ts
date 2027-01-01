/**
 * GitHub Sponsorsの支援を、支援先ごとに集める。
 *
 * 全体の取得は、支援先の一覧の1ページと一緒に、100件の支援先の支援を読む。
 * 支援先1件ずつ読むと、回数の上限（1時間に5,000点）のため、全件に18時間より長くかかる。
 * 支援が1ページに収まらない支援先だけを、1件ずつ読み直す。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub Sponsors」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { upsert } from "../common/database.ts";
import type { Target } from "../common/target.ts";
import {
  addUnits,
  checkFailures,
  finishRound,
  monthRound,
  printSummary,
  runUnits,
  startRound,
  type Status,
  type Unit,
  unreadNamed,
  unreadUnits,
} from "../common/units.ts";
import { readMaintainers, readSponsorables, readSponsorships, type Sponsorship } from "./api.ts";
import { maintainerIds, repositoryNames } from "./source.ts";
import { saveAccount, saveMaintainers, saveSponsorships } from "./store.ts";

/** GraphQLを同時に読む数。 */
const CONCURRENCY = 4;

type Crawl = { db: DatabaseSync; client: Client; now: () => Date };

// --------------------------------------------------
// 支援先
// --------------------------------------------------

/** 支援先の支援を保存し、読み終えた支援先として記録する。 */
function saveSponsorable(
  db: DatabaseSync,
  id: number,
  sponsorships: Sponsorship[],
  fetchedAt: string,
): void {
  saveSponsorships(db, id, sponsorships, fetchedAt);
  upsert(db, "units", {
    kind: "sponsorable",
    name: String(id),
    status: "done",
    fetched_at: fetchedAt,
  });
}

/**
 * IDの支援先の支援を、すべて読む。
 * アカウントがなくなっていれば、undefinedを返す。
 */
function readById({ db, client }: Crawl, id: number): Promise<Sponsorship[] | undefined> {
  const { login } = db.prepare("SELECT login FROM accounts WHERE id = ?").get(id) as {
    login: string;
  };
  return readSponsorships(client, login);
}

// --------------------------------------------------
// 対象の指定
// --------------------------------------------------

/**
 * 対象のリポジトリの支援先と、その支援を読む。
 * 今月に読んだものと、refreshBeforeより後に読んだものは、読まない。
 */
async function crawlTarget(crawl: Crawl, target: Target, refreshBefore: string): Promise<void> {
  const { db, client, now } = crawl;
  const round = monthRound(now(), refreshBefore);

  // 1. リポジトリの支援先を読む。
  const missingRepositories: string[] = [];
  const failed = await runUnits(db, {
    label: "GitHub Sponsorsのリポジトリ",
    unread: unreadNamed(db, "repository", repositoryNames(target), round),
    concurrency: 1,
    now,
    fetch: ({ name }) => readMaintainers(client, name),
    save: ({ name }, accounts): Status => {
      saveMaintainers(db, name, accounts ?? []);
      if (accounts) return "done";
      missingRepositories.push(name);
      return "unavailable";
    },
  });
  checkFailures(failed);
  if (missingRepositories.length > 0) {
    console.log(`見られないリポジトリがあります: ${missingRepositories.join("、")}`);
  }

  // 2. 支援先の支援を読む。
  const ids = maintainerIds(db, target);
  if (ids.length === 0) {
    console.log("対象のOSSの支援先が、見つかりませんでした。");
    return;
  }
  checkFailures(
    await runUnits(db, {
      label: "GitHub Sponsorsの支援先",
      unread: unreadNamed(db, "sponsorable", ids.map(String), round),
      concurrency: CONCURRENCY,
      now,
      fetch: ({ name }) => readById(crawl, Number(name)),
      save: ({ name }, sponsorships, fetchedAt): Status => {
        if (!sponsorships) return "unavailable";
        saveSponsorships(db, Number(name), sponsorships, fetchedAt);
        return "done";
      },
    }),
  );
}

// --------------------------------------------------
// 全体
// --------------------------------------------------

/**
 * 支援を受け取れるすべてのアカウントの支援を読む。
 * 一覧のページ（page）と、1ページに収まらない支援先（rest）を、回ごとの単位にする。
 */
async function crawlAll(crawl: Crawl, refreshBefore: string): Promise<void> {
  const { db, client, now } = crawl;
  const round = startRound(db, now(), refreshBefore);
  /** 単位の名前は、{回の番号}:{続きの位置かID}。 */
  const prefix = `${round.id}:`;
  const valueOf = ({ name }: Unit) => name.slice(prefix.length);
  addUnits(db, "page", [prefix]);

  /** 一覧の1ページを保存し、次のページと、読み直す支援先を足す。 */
  const savePage = (
    { pageInfo, nodes }: Awaited<ReturnType<typeof readSponsorables>>,
    fetchedAt: string,
  ) => {
    for (const account of nodes) {
      saveAccount(db, account);
      const { sponsorshipsAsMaintainer: first } = account;
      if (first.pageInfo.hasNextPage) addUnits(db, "rest", [`${prefix}${account.databaseId}`]);
      else saveSponsorable(db, account.databaseId, first.nodes, fetchedAt);
    }
    if (pageInfo.hasNextPage) addUnits(db, "page", [`${prefix}${pageInfo.endCursor}`]);
  };

  type Result =
    | { page: Awaited<ReturnType<typeof readSponsorables>> }
    | { sponsorships: Sponsorship[] | undefined };

  const failed = await runUnits<Result>(db, {
    label: "GitHub Sponsors",
    unread: () => unreadUnits(db, ["page", "rest"]).filter(({ name }) => name.startsWith(prefix)),
    concurrency: CONCURRENCY,
    now,
    fetch: async (unit) =>
      unit.kind === "page"
        ? { page: await readSponsorables(client, valueOf(unit) || null) }
        : { sponsorships: await readById(crawl, Number(valueOf(unit))) },
    save: (unit, result, fetchedAt) => {
      if ("page" in result) savePage(result.page, fetchedAt);
      else if (!result.sponsorships) return "unavailable";
      else saveSponsorable(db, Number(valueOf(unit)), result.sponsorships, fetchedAt);
      return "done";
    },
  });
  checkFailures(failed);
  if (!round.finishedAt) finishRound(db, round, now());
}

// --------------------------------------------------
// 取得
// --------------------------------------------------

/**
 * 今の支援を集める。
 * 対象があればその支援先を、なければすべての支援先を読む。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlSponsors({
  target,
  refreshBefore = "",
  now = () => new Date(),
  ...rest
}: {
  db: DatabaseSync;
  client: Client;
  target?: Target;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const crawl = { ...rest, now };
  if (target) await crawlTarget(crawl, target, refreshBefore);
  else await crawlAll(crawl, refreshBefore);
  printSummary(crawl.db, "GitHub Sponsors", {
    label: "支援（支援先、支援者、月）",
    table: "sponsorships",
  });
}
