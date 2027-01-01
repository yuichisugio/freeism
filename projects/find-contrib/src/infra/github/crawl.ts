/**
 * GitHubのリポジトリの一覧と、リポジトリごとのPR、Issue、Discussion、コミット、ほかの活動を集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { type Client, TooHeavyError } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { transaction } from "../common/database.ts";
import { lastFinishedMonth, monthsBetween, nextMonth, type Period } from "../common/period.ts";
import {
  checkFailures,
  monthRound,
  printSummary,
  readAll,
  runUnits,
  type Unit,
  unreadNamed,
} from "../common/units.ts";
import { readList, readRepository } from "./api.ts";
import { findMergedNumbers, readRepositoryPage, readRest, type RepositoryPage } from "./page.ts";
import {
  advance,
  catchUp,
  type Connection,
  isCovered,
  type Months,
  pendingConnections,
  type Progress,
  sinceOf,
  startRead,
} from "./progress.ts";
import { listUnit, type RepositoryScope } from "./source.ts";
import {
  loadRead,
  markMergeCommits,
  saveList,
  saveMergedNumbers,
  savePage,
  saveRead,
  saveRepository,
  toRead,
  unlist,
} from "./store.ts";

/** 同時に読むリポジトリの数。 */
const CONCURRENCY = 4;
/** GitHubで最初のリポジトリが作られた月。 */
const FIRST_MONTH = "2007-10";
/**
 * 1ページで、最初に読む一覧ごとの件数。
 * すべての一覧をまとめると、20件でも時間切れになることがある。
 */
const FIRST_PAGE_SIZE = 10;
/** コメントなどの続きと、コミットの通ったPRで、1回にまとめる件数の上限。 */
const MAX_PAGE_SIZE = 100;
/** 速く読めたら増やす件数。 */
const PAGE_SIZE_STEP = 10;
/**
 * 速く読めたとみなす時間。
 * GitHubは、10秒で処理を打ち切る。
 */
const FAST_MS = 4000;

/** 読むリポジトリか、翻訳のパス。 */
type ReadUnit = Unit & { id: string; path: string };
type Context = {
  db: DatabaseSync;
  client: Client;
  now: () => Date;
  /** スターの数はあるのに、付けた人の一覧が見られなかったリポジトリのID。 */
  hiddenStars: Set<string>;
};

// --------------------------------------------------
// 読むリポジトリ
// --------------------------------------------------

/**
 * 対象の名前を、IDと今の名前に直して保存する。
 * 見つからない名前があれば、エラーを投げる。
 */
async function resolveTarget(
  { db, client }: Context,
  { target }: Extract<RepositoryScope, { target: unknown }>,
): Promise<ReadUnit[]> {
  const wanted = [
    ...target.repositories.map((name) => ({ name, path: "" })),
    ...target.translations.map(({ repository, path }) => ({ name: repository, path })),
  ];
  const units: ReadUnit[] = [];
  const unknown: string[] = [];
  for (const { name, path } of wanted) {
    const repository = await readRepository(client, name);
    if (!repository) {
      unknown.push(name);
      continue;
    }
    transaction(db, () => {
      saveRepository(db, repository);
      db.prepare("INSERT OR REPLACE INTO repository_names (name, repository_id) VALUES (?, ?)").run(
        name,
        repository.id,
      );
    });
    const label = [repository.nameWithOwner, path].filter(Boolean).join(" ");
    units.push({ kind: "repository", name: label, id: repository.id, path });
  }
  if (unknown.length > 0) {
    throw new CommandError(
      `対象のファイルに、見つからないリポジトリがあります: ${unknown.join("、")}`,
    );
  }
  return units;
}

/** スター数の一覧を、今月に読んでいない分と、refreshBeforeより前に読んだ分だけ読む。 */
async function crawlList(
  { db, client, now }: Context,
  minStars: number,
  refreshBefore: string,
): Promise<void> {
  const months = monthsBetween(FIRST_MONTH, now().toISOString().slice(0, 7));
  const names = months.map((month) => listUnit(minStars, month));
  const failed = await runUnits(db, {
    label: "GitHubの一覧",
    unread: unreadNamed(db, "list", names, monthRound(now(), refreshBefore)),
    concurrency: CONCURRENCY,
    now,
    fetch: ({ name }) => {
      const month = name.split(" ")[1]!;
      const [since, until] = [month, nextMonth(month)].map((value) => Date.parse(`${value}-01`));
      return readList(client, minStars, { since: since!, until: until! });
    },
    save: ({ name }, repositories, listedAt) => {
      saveList(db, { minStars, month: name.split(" ")[1]! }, repositories, listedAt);
      return "done";
    },
  });
  checkFailures(failed);
}

/** 一覧のリポジトリのうち、期間を読み終えていないものを、スター数の多い順に返す。 */
function* unreadListed(
  db: DatabaseSync,
  minStars: number,
  months: Months,
): Generator<ReadUnit & { activeAt: string; listedAt: string } & ReturnType<typeof toRead>> {
  const rows = db
    .prepare(
      `SELECT id, name, active_at, listed_at, from_month, read_at, progress
       FROM repositories LEFT JOIN reads ON repository_id = id AND path = ''
       WHERE listed_at IS NOT NULL AND stars >= ? ORDER BY stars DESC, name`,
    )
    .iterate(minStars);
  for (const row of rows) {
    const read = toRead(row);
    if (isCovered(read.range, months)) continue;
    yield {
      kind: "repository",
      name: row.name as string,
      id: row.id as string,
      path: "",
      activeAt: row.active_at as string,
      listedAt: row.listed_at as string,
      ...read,
    };
  }
}

/** 期間に動きのないリポジトリを、一覧を読んだ時点まで読み終えたものとする。 */
function skipQuiet(db: DatabaseSync, minStars: number, months: Months): void {
  const quiet: { id: string; path: string; range: { from: string; readAt: string } }[] = [];
  for (const unit of unreadListed(db, minStars, months)) {
    if (unit.progress) continue;
    const { from, readAt, updatedSince } = startRead(unit.range, months.from, unit.listedAt);
    if (unit.activeAt < updatedSince)
      quiet.push({ id: unit.id, path: "", range: { from, readAt } });
  }
  transaction(db, () => {
    for (const { range, ...unit } of quiet) saveRead(db, unit, { range, progress: undefined });
  });
}

// --------------------------------------------------
// 1つのリポジトリ
// --------------------------------------------------

/**
 * 1回に読む件数を、sizeから始めて、変えながら読む関数を作る。
 * 速く読めたら少しずつ増やし、時間切れなら半分にする。
 * 遅いか時間切れのときにlightenがtrueを返せば、軽くした読み方で、件数を変えずに続ける。
 */
function sizedReader(now: () => Date, size: number) {
  return async <T>(read: (size: number) => Promise<T>, lighten = () => false): Promise<T> => {
    for (;;) {
      const sentAt = now().getTime();
      try {
        const result = await read(size);
        if (now().getTime() - sentAt >= FAST_MS) lighten();
        else size = Math.min(size + PAGE_SIZE_STEP, MAX_PAGE_SIZE);
        return result;
      } catch (error) {
        if (!(error instanceof TooHeavyError)) throw error;
        if (!lighten()) size = Math.floor(size / 2);
      }
    }
  };
}

/**
 * 読む範囲より前のものを、ページから除く。
 * 除いたものがあれば、その一覧は読み終えたものとする。
 * Discussionの一覧は、更新の順に並んでいないことがあるため、ページのすべてを除くまで続ける。
 * コミットは、読む範囲を指定して読み、ウォッチは日時がないため、除かない。
 */
function cutPage(page: RepositoryPage, progress: Progress): void {
  const cut = <T extends { createdAt: string; updatedAt?: string }>(
    name: Connection,
    list: { nodes: T[]; pageInfo: { hasNextPage: boolean } } | undefined,
  ) => {
    if (!list) return;
    const since = sinceOf(progress, name);
    const nodes = list.nodes.filter(({ createdAt, updatedAt = createdAt }) => updatedAt >= since);
    const isEnd = name === "discussions" ? nodes.length === 0 : nodes.length < list.nodes.length;
    list.nodes = nodes;
    if (isEnd) list.pageInfo.hasNextPage = false;
  };
  cut("pullRequests", page.pullRequests);
  cut("issues", page.issues);
  cut("discussions", page.discussions);
  cut("releases", page.releases);
  cut("forks", page.forks);
  cut("stargazers", page.stargazers);
  cut("commitComments", page.commitComments);
}

/**
 * リポジトリを1ページずつ、コメントなどの続きを含めて読む関数を作る。
 * 遅いか時間切れなら、コミットに関連するPRを読まずに続ける。
 * 関数は、ページと、次に読む位置を返し、リポジトリがなくなっていれば、undefinedを返す。
 */
function pageReader({ client, now }: Context, unit: ReadUnit) {
  const readSized = sizedReader(now, FIRST_PAGE_SIZE);
  const readRestSized = sizedReader(now, MAX_PAGE_SIZE);
  let associated = true;
  return async (
    progress: Progress,
  ): Promise<{ page: RepositoryPage; cursors: Progress["cursors"] } | undefined> => {
    const connections = pendingConnections(progress, unit.path);
    const page = await readSized(
      (size) => readRepositoryPage(client, unit, { connections, progress, size, associated }),
      () => {
        if (!associated || !connections.includes("commits")) return false;
        associated = false;
        return true;
      },
    );
    if (!page) return undefined;

    cutPage(page, progress);
    while (await readRestSized((count) => readRest(client, unit, page, count)));
    const cursors = Object.fromEntries(
      connections.map((name) => {
        const info = page[name]?.pageInfo;
        return [name, info?.hasNextPage ? info.endCursor : null];
      }),
    );
    return { page, cursors };
  };
}

/**
 * 関連するPRを読まなかったコミットが、PRを通ったかを調べる。
 * リポジトリがなくなっていれば、falseを返す。
 */
async function checkCommits({ db, client, now }: Context, id: string): Promise<boolean> {
  const oids = transaction(db, () => markMergeCommits(db, id));
  const readSized = sizedReader(now, FIRST_PAGE_SIZE);
  for (let start = 0; start < oids.length;) {
    const numbers = await readSized((size) =>
      findMergedNumbers(client, id, oids.slice(start, start + size)),
    );
    if (!numbers) return false;
    transaction(db, () => saveMergedNumbers(db, id, numbers));
    start += numbers.size;
  }
  return true;
}

/** 1つのリポジトリかパスを、期間に足りるまで読む。 */
async function crawlRepository(context: Context, unit: ReadUnit, months: Months): Promise<void> {
  const { db, now, hiddenStars } = context;
  const { id, path } = unit;
  let readPage = pageReader(context, unit);
  /** 読めなくなったリポジトリを、対象から外す。 */
  const drop = () => {
    unlist(db, id);
    console.error(`見られなくなったため、対象から外しました: ${unit.name}`);
  };
  let { range, progress } = loadRead(db, id, path);
  // 途中の位置が、期間の最初の月まで届かなければ、始めから読み直す。
  if (progress && progress.from > months.from) progress = undefined;

  while (!isCovered(range, months)) {
    progress ??= startRead(range, months.from, now().toISOString());
    if (pendingConnections(progress, path).length > 0) {
      const read = await readPage(progress);
      if (!read) return drop();
      const { page, cursors } = read;
      if (page.stargazers?.totalCount === 0 && page.stargazerCount > 0) hiddenStars.add(id);
      const next = advance(progress, cursors);
      transaction(db, () => {
        savePage(db, unit, page);
        saveRead(db, unit, { range, progress: next });
      });
      progress = next;
      continue;
    }

    const more = catchUp(progress, now().toISOString());
    if (more) {
      progress = more;
      // 軽い一覧だけを読んで増えた件数のままでは、重すぎる。
      readPage = pageReader(context, unit);
      continue;
    }
    if (path === "" && !(await checkCommits(context, id))) return drop();
    range = { from: progress.from, readAt: progress.readAt };
    progress = undefined;
    saveRead(db, unit, { range, progress });
  }
}

/**
 * 範囲のリポジトリの、期間の活動を集める。
 * 失敗したものがあれば、一覧を書いたエラーを投げる。
 */
export async function crawlGithub({
  scope,
  period,
  refreshBefore = "",
  now = () => new Date(),
  ...connection
}: {
  db: DatabaseSync;
  client: Client;
  scope: RepositoryScope;
  period: Period;
  /** この日時より前に読んだものは、そのあとに変わった分を読む。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const context: Context = { ...connection, now, hiddenStars: new Set() };
  const { db, hiddenStars } = context;
  const months: Months = {
    ...(period.all ? { from: "", to: lastFinishedMonth(now()) } : period),
    refreshBefore,
  };

  let unread: () => ReadUnit[];
  if ("target" in scope) {
    const units = await resolveTarget(context, scope);
    unread = () => units.filter(({ id, path }) => !isCovered(loadRead(db, id, path).range, months));
  } else {
    await crawlList(context, scope.minStars, refreshBefore);
    skipQuiet(db, scope.minStars, months);
    unread = () => [...unreadListed(db, scope.minStars, months)];
  }

  const failed = await readAll({
    label: "GitHubのリポジトリ",
    unread,
    concurrency: CONCURRENCY,
    read: (unit) => crawlRepository(context, unit, months),
  });
  if (hiddenStars.size > 0) {
    console.log(
      `スターを付けた人の一覧は、トークンの持ち主が管理するリポジトリでだけ見られます。見られなかったリポジトリ: ${hiddenStars.size}件`,
    );
  }
  checkFailures(failed);
  printSummary(db, "GitHub", { label: "PR", table: "pull_requests" });
}
