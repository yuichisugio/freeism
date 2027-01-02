# find-contrib

English (This page) | [日本語](../README.md)

Tools that find contributions and calculate contribution scores.

## Specifications

The specifications are written in Japanese.

| Version | Content                                                                                        | Documents                                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| v0.1    | CLI that examines the dependencies and contributions of one OSS                                | [Finding contributions](specification/v0.1/find.ja.md), [Calculating contribution scores](specification/v0.1/calc.ja.md)   |
| v0.2    | Collection of scripts, website, and a ranking that broadly evaluates contributors of major OSS | [Scripts and website](specification/v0.2/scripts-and-site.ja.md), [OSS contributor ranking](specification/v0.2/main.ja.md) |
| v0.3    | CLI that collects service data into SQLite and scores people’s contributions and libraries     | [Contribution database and shared scoring](specification/v0.3/main.ja.md)                                                  |

## Folder Structure

`src/infra/` fetches the data, and `src/calc-contrib/` scores it.
Each folder inside `src/infra/` and `src/calc-contrib/` is one fetcher or one evaluation.

| Folder                                   | Role                                                                | Status                                                                                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/infra/`                             | Fetches service data into SQLite                                    | Supports Zenn, Qiita and dev.to articles, their Hatena Bookmark counts, Stack Overflow, Open Collective, the Chrome Web Store, GitHub, GitHub Sponsors, 13 package registries and OpenAlex                                            |
| `src/calc-contrib/`                      | Calculates contribution scores from the fetched data                | Supports 19 kinds of GitHub activities, vulnerability reports, translations, GitHub Sponsors, Zenn, Qiita and dev.to articles, Stack Overflow answers, Open Collective donations and admins, Chrome extensions, and combining results |
| `src/calc-contrib/library-score/`        | Scores a library itself                                             | Supports 13 package registries and GitHub stars                                                                                                                                                                                       |
| `src/calc-contrib/library-distribution/` | Divides the score of a library among the libraries it depends on    | Supports the GitHub dependency graph. Weights can be changed in JSON                                                                                                                                                                  |
| `src/calc-contrib/paper-openalex/`       | Calculates the influence of the world’s papers from their citations | Supports the whole public snapshot of OpenAlex                                                                                                                                                                                        |
| `src/calc-contrib/service-score/`        | Estimates the users of the world’s services and scores them         | Supports the top one million. Users without a published number are estimated from the rank                                                                                                                                            |
| `site/`                                  | Website that shows how the scripts calculate, with example results  | Covers the eleven evaluations of people and the two library calculations                                                                                                                                                              |

For the eleven evaluations of people and the two library calculations in `src/calc-contrib/`, `script.json` in each folder holds its name, evaluation axis, required tools, steps and a summary of the formula.

## Prerequisites

- Node.js 22.23 or later
- `gh`, authenticated with `gh auth login`

Additional requirements of each script are written in `document.md` in its folder.

## Usage

Calculate each developer's contribution to a designated OSS.

```shell
export GITHUB_TOKEN="$(gh auth token)"
echo '{"name":"hono","repositories":["honojs/hono"]}' > target.json
node src/infra/github/fetch.ts --month 2026-11 --target target.json
node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
```

The ranking and the CSV for Points are written to `src/calc-contrib/code-github/results/`.

Score a library itself, and divide the score among the libraries it depends on.

```shell
echo '{"name":"hono","repositories":["honojs/hono"],"packages":["npm:hono"]}' > target.json
echo '{"own":0.5,"weights":{"evanw/esbuild":3}}' > weights.json
node src/infra/github-dependencies/fetch.ts --target target.json
node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json
node src/calc-contrib/library-score/main.ts --month 2026-11 --target target.json
node src/calc-contrib/library-distribution/main.ts --points src/calc-contrib/library-score/results/{timestamp}/result.json --weights weights.json
```

Calculate the influence of the world’s papers. Fetching and calculating everything takes about an hour and a half.

```shell
pnpm install
node src/infra/openalex/fetch.ts --all
node src/calc-contrib/paper-openalex/main.ts --all
```

Estimate the users of the top one million services and score them. Fetching needs the environment variable `CLOUDFLARE_API_TOKEN`. [service-score](../src/calc-contrib/service-score/document.md) (Japanese) explains how to get one.

```shell
node src/infra/service-ranking/fetch.ts --month 2026-11
node src/calc-contrib/service-score/main.ts --month 2026-11
```

[Infra](../src/infra/document.md) (Japanese) describes how to fetch data for the other evaluations, import CSV files fetched earlier, and refresh the numbers.
`document.md` in each folder describes how to run the scripts.
[Site](../site/document.md) (Japanese) describes how to deploy the website.

## What the v0.1 Design Cares About

1. Loose coupling
   - Evaluation axes, evaluation logic and data sources can be replaced at any time.
   - Deleting the folder of an evaluation axis or logic leaves the others working. Loose coupling takes priority over avoiding redundancy.
2. Simplicity
   - Code is kept as short as necessary so that more people can understand it.

Evaluation also covers assignments, so we recommend that evaluated repositories set up `.github/CODEOWNERS` to assign reviewers automatically.

## References

- [GitHub GraphQL API: DependencyGraphManifest](https://docs.github.com/en/graphql)
- [Google Open Source Insights (deps.dev)](https://github.com/google/deps.dev?tab=readme-ov-file#data)
- [Libraries.io API](https://libraries.io/api)
