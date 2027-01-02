# find-contrib Guidelines

## Scope

These instructions apply to everything under `projects/find-contrib/`.

## Project Structure

- `src/infra/` fetches data and stores it in SQLite databases. Any folder in `src/` may use it.
- `src/calc-contrib/` scores the data. Its evaluation folders are independent of each other, and deleting one must not break the others. Put only working scripts there. `code-github` scores 19 kinds of GitHub activities.
- Every folder in `src/calc-contrib/` except `common/`, `combine/`, `paper-openalex/` and `service-score/` has `script.json` (name, evaluation axis, tools, steps and rules for the site). Every folder there except `common/` has `document.md` (requirements, procedure, formula, input and output); `src/infra/` has one for the whole folder.
- `src/calc-contrib/library-score/` scores a library itself from its downloads and stars. `src/calc-contrib/library-distribution/` divides that score among the libraries it depends on, with the weights in a JSON file.
- `src/calc-contrib/paper-openalex/` calculates the influence of the world’s papers and the totals of their authors from the OpenAlex snapshot. It does not use the common formula and is not on the site.
- `src/calc-contrib/service-score/` ranks the world’s services up to the one millionth, estimates their users and scores them. It is not on the site, because its source data is for non-commercial use only. `published-users.csv`, `aliases.txt` and `infra-domains.txt` there are maintained by hand.
- `site/` is the Astro site. It shows the eleven evaluations of people and the two library calculations whose `script.json` has the kind `score`, and reads the numbers of the formulas from their configuration files. `site/document.md` describes how to deploy it.
- `docs/specification/<version>/` holds the specification of each version.
- `archive/` holds sample output and `document/` holds background references.
- Generated output is written under `results/` directories. Do not commit it unless the task explicitly asks for it.

## Development Commands

- `node src/infra/github-dependencies/fetch.ts --target target.json` and `node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json` fetch the stars, the dependencies and the downloads of a library in seconds. They call external services, and the former needs `GITHUB_TOKEN`.
- `node src/calc-contrib/library-score/main.ts --month 2026-11 --target target.json` scores the library, and `node src/calc-contrib/library-distribution/main.ts --points {result.json} --weights weights.json` divides the score.
- `node src/infra/github-sponsors/fetch.ts --target target.json` fetches the sponsors of the listed repositories. Without `--target`, it reads every sponsorable account and runs for hours. It calls external services and needs `GITHUB_TOKEN`.
- `node src/infra/zenn/fetch.ts --all` fetches Zenn into its database. It calls external services and runs for hours.
- `node src/infra/qiita/fetch.ts --month 2026-11` fetches one month of Qiita into its database. It calls external services and needs `QIITA_TOKEN` to finish within the hour.
- `node src/infra/dev-to/fetch.ts --month 2026-11` fetches one month of dev.to into its database. It calls external services and needs `DEV_TO_API_KEY`, unless `--target` names the tags to fetch.
- `node src/infra/stack-overflow/fetch.ts --month 2026-11` and `node src/infra/open-collective/fetch.ts --month 2026-11` fetch one month into their databases in a few minutes. They call external services.
- `node src/infra/chrome-web-store/fetch.ts --all` fetches the Chrome Web Store into its database. It calls external services and runs for hours.
- `node src/infra/github/fetch.ts --month 2026-11 --target target.json` fetches the listed GitHub repositories into the database. `--min-stars N` fetches every repository with that many stars and can run for days. `node src/infra/github/fetch-advisories.ts` fetches all reviewed advisories in about twelve minutes. They call external services and need `GITHUB_TOKEN`.
- `node src/infra/openalex/fetch.ts --all` fetches all works and references of the OpenAlex snapshot in about 40 minutes and needs 40 GB of free disk space. `node src/calc-contrib/paper-openalex/main.ts --all` scores them in about 55 minutes and needs 16 GB of memory. To try a part, use `--files 20` for the former and add `--partial` to the latter.
- `node src/infra/service-ranking/fetch.ts --month 2026-11` fetches the files of Cloudflare Radar and CrUX into the database in under a minute. It calls external services and needs `CLOUDFLARE_API_TOKEN`. `node src/infra/service-ranking/import.ts --month 2026-11 --input {folder}` loads files that were fetched earlier, and `node src/calc-contrib/service-score/main.ts --month 2026-11` scores the services. Do not commit the source files or the results.
- Add `--refresh YYYY-MM-DD` to a fetch command to re-read only the data of the period that was last read before that date.
- `node src/infra/{zenn,qiita,chrome-web-store,open-collective}/import.ts` loads CSV files that were fetched earlier. `node src/infra/stack-overflow/import.ts` loads the official data dump without extracting it. Run either without arguments to see the required ones.
- `node src/calc-contrib/article-zenn/main.ts --month 2026-11` scores the articles from the databases. `article-qiita` and `article-dev-to` take the same arguments.
- `node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11`, `node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11` and `node src/calc-contrib/admin-open-collective/main.ts --month 2026-11` score the answers, the donations and the admins from the databases.
- `node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json` scores 19 kinds of GitHub activities. It also takes `--min-stars N` and `--kinds pull_request,review`. `translation-github` needs `--target`, and `vulnerability-github` and `sponsor-github` work without either.
- `node src/calc-contrib/extension-chrome-web-store/main.ts --all` ranks Chrome extensions and their authors from the database.
- `pnpm test`, `pnpm check` and `pnpm site:check` test and type-check the scripts and the site.

## TypeScript Style

- Use ES modules and include the `.ts` extension in relative imports. Do not add dependencies without a need.
- Put calculation numbers in `config.json` of each script or evaluation, not in code.
- Give each function a short Japanese JSDoc, one sentence per line, and separate sections with `// ` followed by 50 `-`.
- Write tests next to the code as `*.test.ts`, importing `describe`, `it` and `expect` from `vite-plus/test`.

## Testing and Verification

- For TypeScript changes, run `pnpm test` and `pnpm check`, plus `pnpm site:check` for the site. Tests do not call external APIs.
- After changing a fetcher, run it against a small public repository or one month.
- If network APIs or authentication are required, document the command that could not be run and the missing prerequisite.
- Avoid changing the documented output schema unless the task requires it.

## Security

- Authenticate with `gh auth login` before running data jobs. Never hardcode tokens; pass secrets through the shell environment.
