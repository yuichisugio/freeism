/**
 * GitHubのリポジトリの一覧と、PR、レビュー、Issue、回答、コミットを集める。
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
import {
  findMergedCommits,
  readList,
  readRepository,
  readRepositoryPage,
  type RepositoryPage,
} from "./api.ts";
import {
  advance,
  catchUp,
  isCovered,
  type Months,
  pendingConnections,
  type Progress,
  startRead,
} from "./progress.ts";
import { listUnit, type RepositoryScope } from "./source.ts";
import {
  loadRead,
  markMergeCommits,
  saveList,
  saveMerged,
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
const FIRST_PAGE_SIZE = 50;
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
type Context = { db: DatabaseSync; client: Client; now: () => Date };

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
 * 1回に読む件数を変えながら読む関数を作る。
 * 速く読めたら少しずつ増やし、時間切れなら半分にする。
 * 遅いか時間切れのときにlightenがtrueを返せば、軽くした読み方で、件数を変えずに続ける。
 */
function sizedReader(now: () => Date) {
  let size = FIRST_PAGE_SIZE;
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
 * リポジトリを1ページずつ読む関数を作る。
 * 遅いか時間切れなら、コミットに関連するPRを読まずに続ける。
 */
function pageReader({ client, now }: Context, unit: ReadUnit) {
  const readSized = sizedReader(now);
  let associated = true;
  return (progress: Progress): Promise<RepositoryPage | undefined> => {
    const connections = pendingConnections(progress, unit.path);
    return readSized(
      (size) => readRepositoryPage(client, unit, { connections, progress, size, associated }),
      () => {
        if (!associated || !connections.includes("commits")) return false;
        associated = false;
        return true;
      },
    );
  };
}

/**
 * 読む範囲より前に更新されたものを除き、続きの位置を返す。
 * 除いたものがあれば、その一覧は読み終えたものとする。
 * Discussionの一覧は、更新の順に並んでいないことがあるため、ページのすべてを除くまで続ける。
 */
function cutPage(page: RepositoryPage, { updatedSince }: Progress) {
  const cursors: Progress["cursors"] = { commits: null };
  for (const name of ["pullRequests", "issues", "discussions"] as const) {
    const list = page[name];
    if (!list) continue;
    const count = list.nodes.length;
    // 3つの一覧の要素は、どれも更新の日時を持つ。
    const nodes = (list.nodes as { updatedAt: string }[]).filter(
      ({ updatedAt }) => updatedAt >= updatedSince,
    );
    list.nodes = nodes as typeof list.nodes;
    const isEnd = name === "discussions" ? nodes.length === 0 : nodes.length < count;
    cursors[name] = !isEnd && list.pageInfo.hasNextPage ? list.pageInfo.endCursor : null;
  }
  if (page.commits?.pageInfo.hasNextPage) cursors.commits = page.commits.pageInfo.endCursor;
  return cursors;
}

/**
 * 関連するPRを読まなかったコミットが、PRを通ったかを調べる。
 * リポジトリがなくなっていれば、falseを返す。
 */
async function checkCommits({ db, client, now }: Context, id: string): Promise<boolean> {
  const oids = transaction(db, () => markMergeCommits(db, id));
  const readSized = sizedReader(now);
  for (let start = 0; start < oids.length;) {
    const checked = await readSized(async (size) => {
      const part = oids.slice(start, start + size);
      return { part, merged: await findMergedCommits(client, id, part) };
    });
    const { part, merged } = checked;
    if (!merged) return false;
    transaction(db, () => saveMerged(db, id, part, merged));
    start += part.length;
  }
  return true;
}

/** 1つのリポジトリかパスを、期間に足りるまで読む。 */
async function crawlRepository(context: Context, unit: ReadUnit, months: Months): Promise<void> {
  const { db, now } = context;
  const { id, path } = unit;
  const readPage = pageReader(context, unit);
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
      const page = await readPage(progress);
      if (!page) return drop();
      const next = advance(progress, cutPage(page, progress));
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
      continue;
    }
    if (path === "" && !(await checkCommits(context, id))) return drop();
    range = { from: progress.from, readAt: progress.readAt };
    progress = undefined;
    saveRead(db, unit, { range, progress });
  }
}

/**
 * 範囲のリポジトリの、期間の貢献を集める。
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
  const context = { ...connection, now };
  const { db } = context;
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
  checkFailures(failed);
  printSummary(db, "GitHub", { label: "マージされたPR", table: "pull_requests" });
}
