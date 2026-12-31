/**
 * サイトとスクリプトの点を比べるテストで使う、入力の量。
 * @see ./evaluation-points.test.ts
 * @see ./script-points.test.ts
 */
import { kindsOf, measure, type KindId, type Values } from "./lib/kinds.ts";
import { siteScripts } from "./lib/scripts.ts";

const kinds = kindsOf("ja");

/** バーの両端と途中と、結果の例の量。 */
export const inputsOf = (id: KindId): Values[] => {
  const edge = (choose: (limit: number) => number, option: number) =>
    Object.fromEntries(
      kinds[id].inputs.map((input) =>
        "options" in input
          ? [input.key, Object.keys(input.options)[option]!]
          : [input.key, choose(input.limit)],
      ),
    );
  const examples = siteScripts.flatMap(({ examples: people }) =>
    people.flatMap(({ deeds }) =>
      deeds.filter(({ kind }) => kind === id).map(({ values }) => values),
    ),
  );
  return [
    edge(() => 0, 0),
    edge((limit) => limit, 1),
    edge((limit) => Math.ceil(limit / 7), 0),
    ...examples,
  ];
};

/** サイトで試した点。 */
export const pointOf = (id: KindId, values: Values) => measure(kinds[id], values).point;
export const pointsOf = (id: KindId) => inputsOf(id).map((values) => pointOf(id, values));
