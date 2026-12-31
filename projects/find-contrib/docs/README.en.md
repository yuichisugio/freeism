# find-contrib

English (This page) | [日本語](../README.md)

Tools that find contributions and calculate contribution scores.

## Specifications

The specifications are written in Japanese.

| Version | Content                                                                                               | Documents                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| v0.1    | CLI that examines the dependencies and contributions of one OSS                                       | [Finding contributions](specification/v0.1/find.ja.md), [Calculating contribution scores](specification/v0.1/calc.ja.md)   |
| v0.2    | Collection of scripts, website, and a ranking that broadly evaluates contributors of major OSS        | [Scripts and website](specification/v0.2/scripts-and-site.ja.md), [OSS contributor ranking](specification/v0.2/main.ja.md) |
| v0.3    | CLI that collects service data into SQLite and scores each kind of contribution with a shared formula | [Contribution database and shared scoring](specification/v0.3/main.ja.md)                                                  |

## Folder Structure

Each folder in `src/` is one script.
The v0.3 folders `src/infra/` and `src/calc-contrib/` separate fetching from evaluation, and each folder inside them is one fetcher or one evaluation.

| Folder                          | Role                                                               | Status                                                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/github-developer-contrib/` | Examines the activities of a specific OSS’s developers by type     | Supports GitHub                                                                                                                                                                                                              |
| `src/oss-contributor-ranking/`  | Scores contributors across OSS and builds a ranking                | Supports fetching, calculation and checks                                                                                                                                                                                    |
| `src/dependencies-oss-contrib/` | Scores the OSS you develop with                                    | Supports the average of ratings given by people                                                                                                                                                                              |
| `src/github-oss-contrib/`       | Scores widely used OSS                                             | Supports npm and GitHub                                                                                                                                                                                                      |
| `src/software-dependencies/`    | Finds the OSS that a given OSS depends on                          | Supports the GitHub SBOM. Package files and package manager APIs are not implemented                                                                                                                                         |
| `src/infra/`                    | Fetches service data into SQLite                                   | Supports Zenn, Qiita and dev.to articles, their Hatena Bookmark counts, Stack Overflow, Open Collective, the Chrome Web Store, and GitHub                                                                                    |
| `src/calc-contrib/`             | Calculates contribution scores from the fetched data               | Supports the evaluations of Zenn, Qiita and dev.to articles, Stack Overflow answers, Open Collective donations and admins, Chrome extensions, and GitHub code, vulnerability reports and translations, and combining results |
| `site/`                         | Website that shows how the scripts calculate and what they produce | Covers ten evaluations and three scripts                                                                                                                                                                                     |

For the scripts and the ten evaluations in `src/calc-contrib/`, `script.json` in each folder holds its name, evaluation axis, required tools, steps and a summary of the formula.

## Prerequisites

- An environment that runs bash (macOS / Linux)
- `curl`, `jq` and `gh` (authenticated with `gh auth login`)

The OSS contributor ranking uses Node.js 26.15.1 and pnpm 12.31.0.
The v0.3 fetching and evaluation use Node.js 22.23 or later.

Additional requirements of each script are written in `document.md` in its folder.

## Usage

Find the OSS that a repository depends on.

```shell
./src/software-dependencies/main.sh --owner ryoppippi --repo ccusage
```

The result is written to `src/software-dependencies/results/{timestamp}/result.json`.

Calculate each developer's contribution to a designated OSS.

```shell
export GITHUB_TOKEN="$(gh auth token)"
echo '{"name":"hono","repositories":["honojs/hono"]}' > target.json
node src/infra/github/fetch.ts --month 2026-11 --target target.json
node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
```

The ranking and the CSV for Points are written to `src/calc-contrib/code-github/results/`.
[Infra](../src/infra/document.md) (Japanese) describes how to fetch data for the other evaluations, import CSV files fetched earlier, and refresh the numbers.
`document.md` in each folder describes how to run the scripts.

### OSS contributor ranking

Calculate the ranking from a published input snapshot.

```shell
pnpm install --frozen-lockfile
cd projects/find-contrib
# 2027-01-15 is an example date. No snapshot has been published yet.
pnpm ranking calculate --snapshot 2027-01-15 --formula f1
```

[The ranking procedures](../src/oss-contributor-ranking/document.md) (Japanese) describe how to get a snapshot, verify the ranking, publish from fetching onwards, and handle requests to hide a person.

### Output format of dependency OSS

```json
{
  "meta": {
    "createdAt": "2025-08-20T00:00:00Z",
    "specified-oss": { "owner": "ryoppippi", "Repository": "ccusage" }
  },
  "data": [{ "host": "cargo", "repo": "adler2", "purl": "pkg:cargo/adler2@2.0.1" }]
}
```

## What the v0.1 Design Cares About

1. Loose coupling
   - Evaluation axes, evaluation logic and data sources can be replaced at any time.
   - Deleting the folder of an evaluation axis or logic leaves the others working. Loose coupling takes priority over avoiding redundancy.
2. Simplicity
   - Code is kept as short as necessary so that more people can understand it.
3. Shell scripts
   - They are easy to read for people learning any language, need little setup, and can be fixed quickly when requirements change.

Evaluation also covers assignments, so we recommend that evaluated repositories set up `.github/CODEOWNERS` to assign reviewers automatically.

## References

- [GitHub Dependency Graph SBOM](https://docs.github.com/en/rest/dependency-graph/sboms)
- [Google Open Source Insights (deps.dev)](https://github.com/google/deps.dev?tab=readme-ov-file#data)
- [Libraries.io API](https://libraries.io/api)
