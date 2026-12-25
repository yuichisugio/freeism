# find-contrib

English (This page) | [日本語](../README.md)

Tools that find contributions and calculate contribution scores.

## Specifications

The specifications are written in Japanese.

| Version | Content                                                   | Documents                                                                                                                  |
| ------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| v0.1    | CLI that examines the dependencies and contributions of one OSS | [Finding contributions](specification/v0.1/find.ja.md), [Calculating contribution scores](specification/v0.1/calc.ja.md) |
| v0.2    | Ranking that broadly evaluates contributors of major OSS  | [OSS contributor ranking](specification/v0.2/main.ja.md)                                                                    |

## Folder Structure

| Folder                         | Role                                                                 | Status                                                                                      |
| ------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `src/software-dependencies/`   | Finds the OSS that a given OSS depends on                            | Supports the GitHub SBOM. Package files and package manager APIs are not implemented        |
| `src/software-contributor/`    | Finds the contributors of a given OSS                                | Not implemented                                                                             |
| `src/designated-oss-growth/`   | Calculates contributions to the goal "growth of a designated OSS"    | Supports developers, dependency OSS and articles                                            |
| `src/oss-industry-growth/`     | Calculates contributions to the goal "growth of the OSS industry"    | Supports OSS as the unit. Developers as the unit are not implemented                        |
| `src/support-user-work/`       | Evaluates the software and other things used in order to contribute  | Not implemented                                                                             |
| `src/oss-contributor-ranking/` | Builds a ranking of the contributors of major OSS                    | Supports fetching, calculation, checks and the website                                      |

Folders that calculate contribution scores are split in the order "evaluation axis → evaluation logic for each target → data collection / data processing / score calculation".

## Prerequisites

- An environment that runs bash (macOS / Linux)
- `curl`, `jq` and `gh` (authenticated with `gh auth login`)

The OSS contributor ranking uses Node.js 26.13.0 and pnpm 10.33.3.

Additional requirements of each tool are written in `document.md` or `document/` in its folder.

## Usage

Find the OSS that a repository depends on.

```shell
./src/software-dependencies/main.sh --owner ryoppippi --repo ccusage
```

The result is written to `src/software-dependencies/results/{timestamp}/result.json`.

Calculate each developer's contribution to a designated OSS.

```shell
./src/designated-oss-growth/github-developer-contrib/main.sh -u https://github.com/ryoppippi/ccusage -s 2024-01-01 -un 2024-03-31
```

The result is written to `results/` in the folder of that evaluation logic.
Run the other evaluation logic in the same way, with the `main.sh` in each folder.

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
