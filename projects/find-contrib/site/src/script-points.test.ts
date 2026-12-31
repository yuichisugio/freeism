/**
 * サイトで試した点が、同じ入力でスクリプトを動かした点と同じになることを確かめる。
 * @see ../../docs/specification/v0.2/scripts-and-site.ja.md 完成の条件
 */
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { calculate } from "../../src/oss-contributor-ranking/commands/calculate.ts";
import { formula, noOverrides } from "../../src/oss-contributor-ranking/core/testing.ts";
import { sampleSnapshot } from "../../src/oss-contributor-ranking/snapshot/sample.ts";
import { kindsOf, measure } from "./lib/kinds.ts";
import { inputsOf, pointsOf } from "./testing.ts";

const run = promisify(execFile);
const source = fileURLToPath(new URL("../../src/", import.meta.url));
const kinds = kindsOf("ja");

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "script-points-"));
});
afterAll(() => rm(directory, { recursive: true }));

it("広く使われているOSS：点が一致する", async () => {
  const config = JSON.parse(await readFile(join(source, "github-oss-contrib/config.json"), "utf8"));
  const points: number[] = [];
  for (const [index, { npm, stars }] of inputsOf("used").entries()) {
    const output = join(directory, `popular-${index}`);
    await mkdir(output);
    const input = join(output, "processed.json");
    await writeFile(
      input,
      JSON.stringify({
        meta: { weighting: config.weighting },
        data: { npm_download_count: { value: npm }, github_star_count: { value: stars } },
      }),
    );
    await run("bash", [
      "-c",
      `OUTPUT_DIR="${output}"; OUTPUT_PROCESSED_INTEGRATED_DATA_PATH="${input}"
source "${source}github-oss-contrib/scripts/calc-contrib/integration.sh"; calc_contrib`,
    ]);
    const { data } = JSON.parse(await readFile(join(output, "calc-contrib/result.json"), "utf8"));
    points.push(data.contribution_point);
  }
  expect(points).toEqual(pointsOf("used"));
});

it("開発で使っているOSS：点が一致する", async () => {
  const folder = join(directory, "dependency");
  await mkdir(folder);
  for (const file of ["main.sh", "config.json"]) {
    await cp(join(source, "dependencies-oss-contrib", file), join(folder, file));
  }
  const data = inputsOf("rated").map((evaluationCriteria, index) => ({
    repo: `owner/oss-${index}`,
    evaluation: { evaluationCriteria },
  }));
  await writeFile(join(folder, "dependencies.json"), JSON.stringify({ meta: {}, data }));

  await run("bash", [join(folder, "main.sh")]);

  const [file] = await readdir(join(folder, "results/owner_oss-0"));
  const result = JSON.parse(await readFile(join(folder, "results/owner_oss-0", file!), "utf8")) as {
    data: { evaluation: { result: number } }[];
  };
  pointsOf("rated").forEach((point, index) =>
    expect(point).toBeCloseTo(result.data[index]!.evaluation.result, 2),
  );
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
