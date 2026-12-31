# find-contrib Guidelines

## Scope

These instructions apply to everything under `projects/find-contrib/`.

## Project Structure

- Each folder directly under `src/` is one independent script. Deleting one must not break the others. Put only working scripts there.
- `src/infra/` and `src/calc-contrib/` are exceptions to the rule above. `src/infra/` fetches data and stores it in SQLite databases. `src/calc-contrib/` calculates contribution scores from those databases, and its evaluation folders are independent of each other.
- Every script outside `src/infra/` and `src/calc-contrib/`, and every evaluation folder in `src/calc-contrib/`, has `script.json` (name, evaluation axis, tools, steps and rules for the site). `common/` and `combine/` do not. Scripts have `document.md` (requirements, procedure, formula, input and output); `src/infra/` has one for the whole folder, and each folder in `src/calc-contrib/` except `common/` has its own. Shell scripts start from `main.sh`, split into `scripts/{get-data,process-data,calc-contrib,utils}/` where needed.
- `src/dependencies-oss-contrib/` and `src/github-oss-contrib/` calculate contribution scores. `src/github-developer-contrib/` examines the activities of an OSS's developers in detail. `src/software-dependencies/` finds the software that a given OSS depends on.
- `src/oss-contributor-ranking/` ranks the contributors of major OSS in TypeScript. `cli.ts` and `commands/` are the entry points, `core/` is the calculation, `fetch/` calls external services, `snapshot/` reads and writes files, and `config/` holds the formulas and overrides.
- `site/` is the Astro site. It shows the ten evaluations and the three scripts whose `script.json` has the kind `score`, and reads the numbers of the formulas from their configuration files. `pnpm ranking export-site` writes its data to `site/public/data/`.
- `docs/specification/<version>/` holds the specification of each version.
- `archive/` holds sample output and `document/` holds background references.
- Generated output is written under `results/` directories. Do not commit it unless the task explicitly asks for it.

## Development Commands

- `./src/software-dependencies/main.sh --owner OWNER --repo REPO` collects dependencies.
- `./src/github-developer-contrib/main.sh -u https://github.com/OWNER/REPO -s 2024-01-01 -un 2024-03-31 -t pull-request,star` runs a full analysis.
- `./src/github-developer-contrib/main.sh -u https://github.com/OWNER/REPO --month 2024-01` also writes the CSV for Points.
- `./src/github-developer-contrib/main.sh --ratelimit` prints the GitHub API quota.
- `node src/infra/zenn/fetch.ts --all` fetches Zenn into its database. It calls external services and runs for hours.
- `node src/infra/qiita/fetch.ts --month 2026-11` fetches one month of Qiita into its database. It calls external services and needs `QIITA_TOKEN` to finish within the hour.
- `node src/infra/dev-to/fetch.ts --month 2026-11` fetches one month of dev.to into its database. It calls external services and needs `DEV_TO_API_KEY`, unless `--target` names the tags to fetch.
- `node src/infra/stack-overflow/fetch.ts --month 2026-11` and `node src/infra/open-collective/fetch.ts --month 2026-11` fetch one month into their databases in a few minutes. They call external services.
- `node src/infra/chrome-web-store/fetch.ts --all` fetches the Chrome Web Store into its database. It calls external services and runs for hours.
- `node src/infra/github/fetch.ts --month 2026-11 --target target.json` fetches the listed GitHub repositories into the database. `--min-stars N` fetches every repository with that many stars and can run for days. `node src/infra/github/fetch-advisories.ts` fetches all reviewed advisories in about twelve minutes. They call external services and need `GITHUB_TOKEN`.
- Add `--refresh YYYY-MM-DD` to a fetch command to re-read only the data of the period that was last read before that date.
- `node src/infra/{zenn,qiita,chrome-web-store,open-collective}/import.ts` loads CSV files that were fetched earlier. Run it without arguments to see the required ones.
- `node src/calc-contrib/article-zenn/main.ts --month 2026-11` scores the articles from the databases. `article-qiita` and `article-dev-to` take the same arguments.
- `node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11`, `node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11` and `node src/calc-contrib/admin-open-collective/main.ts --month 2026-11` score the answers, the donations and the admins from the databases.
- `node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json` scores pull requests, direct commits, reviews, issues and answers. It also takes `--min-stars N`. `translation-github` needs `--target`, and `vulnerability-github` works without either.
- `node src/calc-contrib/extension-chrome-web-store/main.ts --all` ranks Chrome extensions and their authors from the database.
- `pnpm test`, `pnpm check` and `pnpm site:check` test and type-check the scripts, the ranking and its site.
- `pnpm ranking <command>` runs the ranking CLI (`fetch`, `calculate`, `compare`, `redact`, `check`, `export-site`). `fetch` calls external services and needs `GITHUB_TOKEN`.
- `main.sh --help` shows the flags of the scripts that take arguments. Running a script without arguments starts a real run with its default target.

## Bash Style

- Start with `#!/bin/bash` and `set -euo pipefail`. Indent two spaces and name functions in `lower_snake_case`.
- Keep scripts runnable from any directory by preserving the existing `PROJECT_DIR` / `cd "$(dirname ...)"` pattern.
- Name new directories in kebab-case after what the script scores.
- Quote variable expansions unless word splitting is intended, and use `readonly` for constants.
- Use `jq` for JSON transformation instead of string manipulation.
- Print warnings to stderr and keep normal output concise.
- Keep existing `shellcheck disable=SCxxxx` directives and document any new ones.
- Reuse the `utils.sh` of each tool for argument parsing and tool checks.

## TypeScript Style

- Use ES modules and include the `.ts` extension in relative imports. Do not add dependencies without a need.
- Keep `core/` free of network, file, clock and random access. Put calculation numbers in `config/formulas/` of the ranking or in `config.json` of each evaluation, not in code.
- Give each function a short Japanese JSDoc, one sentence per line, and separate sections with `// ` followed by 50 `-`.
- Write tests next to the code as `*.test.ts`, importing `describe`, `it` and `expect` from `vite-plus/test`.

## Testing and Verification

- For TypeScript changes, run `pnpm test` and `pnpm check`, plus `pnpm site:check` for the site. Tests do not call external APIs.
- Tests of shell scripts are in `test/` of each script. They run `main.sh` with a fake `gh` or `curl`.
- Run `bash -n` and `shellcheck` on changed scripts, then the narrowest relevant script against a small public repository.
- Validate JSON output with `jq` when a change affects formatting or aggregation.
- If network APIs or authentication are required, document the command that could not be run and the missing prerequisite.
- Avoid changing the documented output schema unless the task requires it.

## Security

- Authenticate with `gh auth login` before running data jobs. Never hardcode tokens; pass secrets through the shell environment.
