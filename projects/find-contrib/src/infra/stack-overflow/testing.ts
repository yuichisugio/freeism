/**
 * テスト用の偽のStack Exchange API。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import type { Answer, Question } from "./api.ts";

export type FakeStackOverflow = {
  questions: Question[];
  /** 別名のタグと、正式な名前。 */
  synonyms?: Record<string, string>;
  /** 1日に使える回数。使い切ると、400を返す。 */
  quota?: number;
  /** 応答に付ける、次の通信まで待つ秒数。 */
  backoff?: number;
};

const PAGE_SIZE = 100;

/** 日時を、APIの秒数にする。 */
export const seconds = (time: string) => Date.parse(time) / 1000;

/** 回答を1件作る。 */
export const answer = (
  id: number,
  createdAt: string,
  changes: Partial<Answer> = {},
): Omit<Answer, "question_id"> => ({
  answer_id: id,
  score: 0,
  is_accepted: false,
  creation_date: seconds(createdAt),
  owner: { user_id: 7, display_name: "dave" },
  ...changes,
});

/** 質問を1件作り、回答に質問のIDを入れる。 */
export function question(
  id: number,
  createdAt: string,
  {
    answers = [],
    ...changes
  }: Partial<Omit<Question, "answers">> & { answers?: Omit<Answer, "question_id">[] } = {},
): Question {
  return {
    question_id: id,
    tags: ["hono"],
    creation_date: seconds(createdAt),
    owner: { user_id: 1, display_name: "捨てる質問者の名前" },
    // 回答がない質問には、answersの項目がない。
    ...(answers.length > 0 && {
      answers: answers.map((source) => ({ ...source, question_id: id })),
    }),
    ...changes,
  };
}

/** 偽のfetchと、受けたURLの記録を返す。 */
export function fakeStackOverflow(data: FakeStackOverflow): {
  fetch: typeof fetch;
  requests: URL[];
} {
  const requests: URL[] = [];

  /** 期間と順番とページで、一覧を絞る。 */
  const page = <T extends { creation_date: number }>(items: T[], params: URLSearchParams) => {
    const from = Number(params.get("fromdate") ?? 0);
    const to = Number(params.get("todate") ?? Infinity);
    const found = items
      .filter(({ creation_date: time }) => time >= from && time < to)
      .toSorted((a, b) => a.creation_date - b.creation_date);
    return { items: found.slice(0, PAGE_SIZE), has_more: found.length > PAGE_SIZE };
  };

  const send = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    requests.push(url);
    if (requests.length > (data.quota ?? Infinity)) {
      return Response.json(
        {
          error_id: 502,
          error_name: "throttle_violation",
          error_message: "too many requests from this IP, more requests available in 100 seconds",
        },
        { status: 400 },
      );
    }
    const { pathname, searchParams: params } = url;
    const backoff = data.backoff === undefined ? {} : { backoff: data.backoff };
    if (pathname === "/2.3/answers") {
      const answers = data.questions.flatMap((source) => source.answers ?? []);
      return Response.json({ ...page(answers, params), ...backoff });
    }
    const ids = /^\/2\.3\/questions\/([\d;]+)$/.exec(pathname)?.[1]?.split(";").map(Number);
    const written = params.get("tagged");
    const tag = data.synonyms?.[written!] ?? written;
    const found = data.questions.filter((source) =>
      ids ? ids.includes(source.question_id) : source.tags.includes(tag!),
    );
    return Response.json({ ...page(found, params), ...backoff });
  };
  return { fetch: send as typeof fetch, requests };
}
