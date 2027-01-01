/**
 * サイトで試した点が、同じ入力でスクリプトを動かした点と同じになることを確かめる。
 * @see ../../docs/specification/v0.3/main.ja.md 計算を試すところ
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { openDatabase, upsert } from "../../src/infra/common/database.ts";
import { calculate } from "../../src/oss-contributor-ranking/commands/calculate.ts";
import { formula, noOverrides } from "../../src/oss-contributor-ranking/core/testing.ts";
import { sampleSnapshot } from "../../src/oss-contributor-ranking/snapshot/sample.ts";
import { roundPoints } from "./lib/format.ts";
import { kindsOf, measure, type KindId, type Values } from "./lib/kinds.ts";
import { siteScripts } from "./lib/scripts.ts";
import { copyFolders, inputsOf, pointOf, runShell } from "./testing.ts";

const kinds = kindsOf("ja");
const FETCHED_AT = "2026-12-01T00:00:00.000Z";

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "script-points-"));
});
afterAll(() => rm(directory, { recursive: true }));

/** projectの、サービスのデータベースを開く。 */
const open = (project: string, service: string) =>
  openDatabase(
    join(project, `src/infra/${service}/results/${service}.db`),
    new URL(`../../src/infra/${service}/schema.sql`, import.meta.url),
  );

/** honoのスター数と、依存先を保存する。 */
const saveHono = (project: string, stars: number, dependencies: string[]) => {
  const db = open(project, "github-dependencies");
  upsert(db, "repositories", { id: "hono", name: "honojs/hono", stars, fetched_at: FETCHED_AT });
  upsert(db, "repository_names", { name: "honojs/hono", repository_id: "hono" });
  for (const name of dependencies) {
    upsert(db, "dependencies", {
      repository_id: "hono",
      path: "package.json",
      manager: "npm",
      package: name,
      repository: name,
    });
  }
  db.close();
};

/**
 * 量ごとに、prepareでデータを入れ、使い方の最後のコマンドを動かす。
 * result.jsonからpointInで読んだ点と、サイトで試した点の組を返す。
 */
const runWithInputs = async (
  folder: string,
  kind: KindId,
  prepare: (project: string, values: Values) => Promise<void>,
  pointIn: (result: any) => number,
) => {
  const { steps } = siteScripts.find((script) => script.folder === folder)!;
  const command = steps.at(-1)!.command.replace("{result folder}", "library");
  return Promise.all(
    inputsOf(kind).map(async (values, index) => {
      const project = join(directory, `${folder}-${index}`);
      await copyFolders(project, ["infra", "calc-contrib/common", folder]);
      await prepare(project, values);
      await runShell(command, project);

      const results = join(project, "src", folder, "results");
      const [output] = await readdir(results);
      const result = JSON.parse(await readFile(join(results, output!, "result.json"), "utf8"));
      return { script: roundPoints(pointIn(result)), site: pointOf(kind, values) };
    }),
  );
};

it("ライブラリの点：使い方のとおりに計算した点と一致する", async () => {
  const points = await runWithInputs(
    "github-oss-contrib",
    "library",
    async (project, { registry, downloads, stars }) => {
      const name = `${registry}:hono`;
      saveHono(project, Number(stars), []);
      const db = open(project, "package-registry");
      upsert(db, "downloads", {
        package: name,
        month: "2026-11",
        downloads: Number(downloads),
        basis: "month",
        fetched_at: FETCHED_AT,
      });
      db.close();
      const target = { name: "hono", repositories: ["honojs/hono"], packages: [name] };
      await writeFile(join(project, "target.json"), JSON.stringify(target));
    },
    (result) => result.points,
  );

  expect(points.map(({ site }) => site)).toEqual(points.map(({ script }) => script));
  expect(points[1]!.site).toBeGreaterThan(0);
});

it("ライブラリの点の分配：使い方のとおりに分けた依存先の点と一致する", async () => {
  const points = await runWithInputs(
    "software-dependencies",
    "dependency",
    async (project, { points: library, own, weight, total }) => {
      saveHono(project, 0, ["a/a", "b/b"]);
      const scored = join(project, "src/github-oss-contrib/results/library");
      await mkdir(scored, { recursive: true });
      await writeFile(
        join(scored, "result.json"),
        JSON.stringify({
          name: "hono",
          month: "2026-11",
          repositories: ["honojs/hono"],
          points: library,
        }),
      );
      const weights = { "a/a": Number(weight), "b/b": Number(total) - Number(weight) };
      await writeFile(join(project, "weights.json"), JSON.stringify({ own, weights }));
    },
    (result) => result.distribution.find(({ name }: { name: string }) => name === "a/a").points,
  );

  expect(points.map(({ site }) => site)).toEqual(points.map(({ script }) => script));
  expect(points.at(-1)!.site).toBeGreaterThan(0);
});

it("OSS全体の貢献者：参加したOSSごとの点が一致する", () => {
  const { people, oss } = calculate(sampleSnapshot, formula, noOverrides);
  const contributions = people.flatMap((person) => person.contributions);

  expect(contributions).toHaveLength(3);
  for (const { repository, commits, pullRequests, issues, points } of contributions) {
    const project = oss.find((one) => one.repository === repository)!;
    const { point } = measure(kinds.share, {
      commits,
      pullRequests,
      issues,
      ossPoints: project.points,
      activity: project.activity,
    });
    expect(Math.abs(point - points)).toBeLessThanOrEqual(0.5);
  }
});
