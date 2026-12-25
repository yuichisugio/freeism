# find-contrib Guidelines

## Scope

These instructions apply to everything under `projects/find-contrib/`.

## Project Structure

- `src/software-dependencies/` finds the software that a given OSS depends on. `main.sh` runs each collection method in `scripts/` and merges their `result.json` files. Method docs live in `document/`.
- `src/software-contributor/` is for finding the contributors of a given OSS.
- `src/designated-oss-growth/`, `src/oss-industry-growth/` and `src/support-user-work/` calculate contribution scores. They are laid out as `src/<strategic-goal>/<metric-target>/`, each with `main.sh`, its configuration, and `scripts/{get-data,process-data,calc-contrib,utils}/` where needed.
- `src/oss-contributor-ranking/` ranks the contributors of major OSS in TypeScript. `cli.ts` and `commands/` are the entry points, `core/` is the calculation, `fetch/` calls external services, `snapshot/` reads and writes files, `config/` holds the formulas and overrides, and `site/` is the Astro site. Procedures live in `document.md`.
- `docs/specification/<version>/` holds the specification of each version.
- `archive/` holds sample output and `document/` holds background references.
- Generated output is written under `results/` directories. Do not commit it unless the task explicitly asks for it.

## Development Commands

- `./src/software-dependencies/main.sh --owner OWNER --repo REPO` collects dependencies.
- `./src/designated-oss-growth/github-developer-contrib/main.sh -u https://github.com/OWNER/REPO -s 2024-01-01 -un 2024-03-31 -t pr,star` runs a full analysis.
- `./src/designated-oss-growth/github-developer-contrib/main.sh --ratelimit` prints the GitHub API quota.
- `pnpm test`, `pnpm check` and `pnpm site:check` test and type-check the ranking and its site.
- `pnpm ranking <command>` runs the ranking CLI (`fetch`, `calculate`, `compare`, `redact`, `check`, `export-site`). `fetch` calls external services and needs `GITHUB_TOKEN`.
- `main.sh --help` shows the flags of the scripts that take arguments. Running a script without arguments starts a real run with its default target.

## Bash Style

- Start with `#!/bin/bash` and `set -euo pipefail`. Indent two spaces and name functions in `lower_snake_case`.
- Keep scripts runnable from any directory by preserving the existing `PROJECT_DIR` / `cd "$(dirname ...)"` pattern.
- Name new directories in kebab-case after the metric target.
- Quote variable expansions unless word splitting is intended, and use `readonly` for constants.
- Use `jq` for JSON transformation instead of string manipulation.
- Print warnings to stderr and keep normal output concise.
- Keep existing `shellcheck disable=SCxxxx` directives and document any new ones.
- Reuse the `utils.sh` of each tool for argument parsing and tool checks.

## TypeScript Style

- Use ES modules and include the `.ts` extension in relative imports. Do not add dependencies without a need.
- Keep `core/` free of network, file, clock and random access. Put calculation numbers in `config/formulas/`, not in code.
- Give each function a short Japanese JSDoc, one sentence per line, and separate sections with `// ` followed by 50 `-`.
- Write tests next to the code as `*.test.ts`, importing `describe`, `it` and `expect` from `vite-plus/test`.

## Testing and Verification

- For TypeScript changes, run `pnpm test` and `pnpm check`, plus `pnpm site:check` for the site. Tests do not call external APIs.
- Run `bash -n` and `shellcheck` on changed scripts, then the narrowest relevant script against a small public repository.
- Validate JSON output with `jq` when a change affects formatting or aggregation.
- If network APIs or authentication are required, document the command that could not be run and the missing prerequisite.
- Avoid changing the documented output schema unless the task requires it.

## Security

- Authenticate with `gh auth login` before running data jobs. Never hardcode tokens; pass secrets through the shell environment.
