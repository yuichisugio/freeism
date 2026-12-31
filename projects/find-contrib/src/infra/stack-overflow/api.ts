/**
 * Stack Exchange APIの応答の型と、質問と回答の読み方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Stack Overflow」
 * @see https://api.stackexchange.com/docs
 * @see ./crawl.test.ts
 */
import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { nextDay } from "../common/period.ts";

const API = "https://api.stackexchange.com/2.3";
/** 1ページの件数と、1回に渡せるIDの数の上限。 */
const PAGE_SIZE = 100;
/**
 * 応答に入れる項目を選ぶフィルター。
 * 本文を含まず、名前の記号をHTMLの書き方に変えないもので、/filters/createで作った。
 */
const FILTER = "7W-GKvr.2mpclYEWlnfRgS*clS)EyWoFVFEA39";
/** 取り直せば直ることのある、エラーの番号。 */
const TEMPORARY_ERRORS = [500, 503];
/** 回数を使い切ったときの、エラーの番号。 */
const THROTTLED = 502;

/** 退会した人には、user_idがない。 */
type Owner = { user_id?: number; display_name?: string };

export type Answer = {
  answer_id: number;
  question_id: number;
  score: number;
  is_accepted: boolean;
  /** 1970年からの秒数。 */
  creation_date: number;
  owner?: Owner;
};

export type Question = {
  question_id: number;
  tags: string[];
  /** 1970年からの秒数。 */
  creation_date: number;
  owner?: Owner;
  /** すべての回答。なければ、項目がない。 */
  answers?: Answer[];
};

type Page<T> = { items: T[]; has_more: boolean; backoff?: number };

/**
 * 失敗の応答から、取り直しても直らない理由を返す。
 * このAPIは、失敗をすべて状態コード400で返し、本文に番号を書く。
 */
export async function stopReason(response: Response): Promise<string | undefined> {
  if (response.status !== 400) return undefined;
  const { error_id: id, error_message: message } = (await response.json()) as {
    error_id: number;
    error_message: string;
  };
  if (TEMPORARY_ERRORS.includes(id)) return undefined;
  if (id !== THROTTLED) return `Stack Overflowが、読み方の誤りを返しました: ${message}`;
  return (
    `Stack Overflowの回数を使い切りました: ${message}\n` +
    "時間をおいて同じコマンドを動かすと、続きから読みます。\n" +
    "環境変数のSTACK_EXCHANGE_KEYにキーを入れると、1日に10,000回まで読めます。\n" +
    "1年の質問が3万件を超えるタグは、キーがないと、1日の回数では読み終わりません。"
  );
}

/**
 * 別名のタグなら、質問に付いている正式な名前を示すエラーを投げる。
 * APIは、別名を正式な名前に読み替えて質問を返す。
 */
function rejectSynonym(tag: string, questions: Question[]): void {
  const [first] = questions;
  if (!first || questions.some(({ tags }) => tags.some((name) => name.toLowerCase() === tag))) {
    return;
  }
  const names = first.tags.filter((name) => questions.every(({ tags }) => tags.includes(name)));
  throw new CommandError(
    `Stack Overflowの「${tag}」は、別名のタグです。` +
      `stackOverflowTagsには、質問に付いている次の名前のうち、正式な名前を書いてください: ${names.join("、")}`,
  );
}

/** Stack Overflowから読む関数を作る。 */
export function createStackOverflowApi(client: Client, key: string | undefined) {
  /** 1ページ読み、待つ指示があれば、次の通信を遅らせる。 */
  async function readPage<T>(path: string, params: Record<string, string>): Promise<Page<T>> {
    const query = new URLSearchParams({
      site: "stackoverflow",
      filter: FILTER,
      pagesize: String(PAGE_SIZE),
      ...params,
      ...(key && { key }),
    });
    const page = (await client.json<Page<T>>(`${API}${path}?${query}`, []))!;
    if (page.backoff) client.pause(page.backoff * 1000);
    return page;
  }

  /**
   * from以降、to未満に書かれたものを、古い順にすべて読む。
   * キーがないと25ページまでしか読めないため、続きは、最後に読んだものの日時から読む。
   * 同じ秒のものは、2回返ることがある。
   */
  async function* listCreated<T extends { creation_date: number }>(
    path: string,
    { from, to, ...params }: { from: string; to: string; tagged?: string },
  ): AsyncGenerator<T> {
    const until = Date.parse(to) / 1000;
    for (let since = Date.parse(from) / 1000; ;) {
      const { items, has_more: hasMore } = await readPage<T>(path, {
        ...params,
        order: "asc",
        sort: "creation",
        fromdate: String(since),
        todate: String(until),
      });
      yield* items;
      if (!hasMore) return;
      since = items.at(-1)!.creation_date;
    }
  }

  return {
    /** 1日（UTC）に書かれた回答の付いた質問を、すべての回答と一緒に返す。 */
    async day(date: string): Promise<Question[]> {
      const range = { from: date, to: nextDay(date) };
      const ids = new Set<number>();
      for await (const answer of listCreated<Answer>("/answers", range)) {
        ids.add(answer.question_id);
      }

      const questions: Question[] = [];
      const waiting = [...ids];
      while (waiting.length > 0) {
        const path = `/questions/${waiting.splice(0, PAGE_SIZE).join(";")}`;
        questions.push(...(await readPage<Question>(path, {})).items);
      }
      return questions;
    },

    /**
     * タグの付いた、その年（UTC）の質問を、すべての回答と一緒に返す。
     * tagは、小文字で渡す。
     */
    async tagged(tag: string, year: number): Promise<Question[]> {
      const range = { from: `${year}-01-01`, to: `${year + 1}-01-01` };
      const questions = new Map<number, Question>();
      for await (const question of listCreated<Question>("/questions", { ...range, tagged: tag })) {
        questions.set(question.question_id, question);
      }
      const found = [...questions.values()];
      rejectSynonym(tag, found);
      return found;
    },
  };
}
