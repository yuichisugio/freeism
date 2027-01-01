# find-contrib Guidelines

## Scope

These instructions apply to everything under `projects/find-contrib/`.

## Project Structure

- `src/infra/` fetches data and stores it in SQLite databases. Any folder in `src/` may use it. The other folders directly under `src/` score the data, and deleting one must not break the others. Put only working scripts there.
- `src/calc-contrib/` scores people's contributions, and its evaluation folders are independent of each other. `code-github` scores 19 kinds of GitHub activities.
- Every script outside `src/infra/` and `src/calc-contrib/`, and every evaluation folder in `src/calc-contrib/`, has `script.json` (name, evaluation axis, tools, steps and rules for the site). `common/` and `combine/` do not. Scripts have `document.md` (requirements, procedure, formula, input and output); `src/infra/` has one for the whole folder, and each folder in `src/calc-contrib/` except `common/` has its own.
- `src/github-oss-contrib/` scores a library itself from its downloads and stars. `src/software-dependencies/` divides that score among the libraries it depends on, with the weights in a JSON file.
- `src/oss-contributor-ranking/` ranks the contributors of major OSS in TypeScript. `cli.ts` and `commands/` are the entry points, `core/` is the calculation, `fetch/` calls external services, `snapshot/` reads and writes files, and `config/` holds the formulas and overrides.
- `site/` is the Astro site. It shows the eleven evaluations and the three scripts whose `script.json` has the kind `score`, and reads the numbers of the formulas from their configuration files. `pnpm ranking export-site` writes its data to `site/public/data/`.
- `docs/specification/<version>/` holds the specification of each version.
- `archive/` holds sample output and `document/` holds background references.
- Generated output is written under `results/` directories. Do not commit it unless the task explicitly asks for it.

## Development Commands

- `node src/infra/github-dependencies/fetch.ts --target target.json` and `node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json` fetch the stars, the dependencies and the downloads of a library in seconds. They call external services, and the former needs `GITHUB_TOKEN`.
- `node src/github-oss-contrib/main.ts --month 2026-11 --target target.json` scores the library, and `node src/software-dependencies/main.ts --points {result.json} --weights weights.json` divides the score.
- `node src/infra/github-sponsors/fetch.ts --target target.json` fetches the sponsors of the listed repositories. Without `--target`, it reads every sponsorable account and runs for hours. It calls external services and needs `GITHUB_TOKEN`.
- `node src/infra/zenn/fetch.ts --all` fetches Zenn into its database. It calls external services and runs for hours.
- `node src/infra/qiita/fetch.ts --month 2026-11` fetches one month of Qiita into its database. It calls external services and needs `QIITA_TOKEN` to finish within the hour.
- `node src/infra/dev-to/fetch.ts --month 2026-11` fetches one month of dev.to into its database. It calls external services and needs `DEV_TO_API_KEY`, unless `--target` names the tags to fetch.
- `node src/infra/stack-overflow/fetch.ts --month 2026-11` and `node src/infra/open-collective/fetch.ts --month 2026-11` fetch one month into their databases in a few minutes. They call external services.
- `node src/infra/chrome-web-store/fetch.ts --all` fetches the Chrome Web Store into its database. It calls external services and runs for hours.
- `node src/infra/github/fetch.ts --month 2026-11 --target target.json` fetches the listed GitHub repositories into the database. `--min-stars N` fetches every repository with that many stars and can run for days. `node src/infra/github/fetch-advisories.ts` fetches all reviewed advisories in about twelve minutes. They call external services and need `GITHUB_TOKEN`.
- Add `--refresh YYYY-MM-DD` to a fetch command to re-read only the data of the period that was last read before that date.
- `node src/infra/{zenn,qiita,chrome-web-store,open-collective}/import.ts` loads CSV files that were fetched earlier. `node src/infra/stack-overflow/import.ts` loads the official data dump without extracting it. Run either without arguments to see the required ones.
- `node src/calc-contrib/article-zenn/main.ts --month 2026-11` scores the articles from the databases. `article-qiita` and `article-dev-to` take the same arguments.
- `node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11`, `node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11` and `node src/calc-contrib/admin-open-collective/main.ts --month 2026-11` score the answers, the donations and the admins from the databases.
- `node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json` scores 19 kinds of GitHub activities. It also takes `--min-stars N` and `--kinds pull_request,review`. `translation-github` needs `--target`, and `vulnerability-github` and `sponsor-github` work without either.
- `node src/calc-contrib/extension-chrome-web-store/main.ts --all` ranks Chrome extensions and their authors from the database.
- `pnpm test`, `pnpm check` and `pnpm site:check` test and type-check the scripts, the ranking and its site.
- `pnpm ranking <command>` runs the ranking CLI (`fetch`, `calculate`, `compare`, `redact`, `check`, `export-site`). `fetch` calls external services and needs `GITHUB_TOKEN`.

## TypeScript Style

- Use ES modules and include the `.ts` extension in relative imports. Do not add dependencies without a need.
- Keep `core/` free of network, file, clock and random access. Put calculation numbers in `config/formulas/` of the ranking or in `config.json` of each evaluation, not in code.
- Give each function a short Japanese JSDoc, one sentence per line, and separate sections with `// ` followed by 50 `-`.
- Write tests next to the code as `*.test.ts`, importing `describe`, `it` and `expect` from `vite-plus/test`.

## Testing and Verification

- For TypeScript changes, run `pnpm test` and `pnpm check`, plus `pnpm site:check` for the site. Tests do not call external APIs.
- After changing a fetcher, run it against a small public repository or one month.
- If network APIs or authentication are required, document the command that could not be run and the missing prerequisite.
- Avoid changing the documented output schema unless the task requires it.

## Security

- Authenticate with `gh auth login` before running data jobs. Never hardcode tokens; pass secrets through the shell environment.
