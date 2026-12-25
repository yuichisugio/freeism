# find-contrib Guidelines

## Scope

These instructions apply to everything under `projects/find-contrib/`.

## Project Structure

- `src/software-dependencies/` finds the software that a given OSS depends on. `main.sh` runs each collection method in `scripts/` and merges their `result.json` files. Method docs live in `document/`.
- `src/software-contributor/` is for finding the contributors of a given OSS.
- `src/designated-oss-growth/`, `src/oss-industry-growth/` and `src/support-user-work/` calculate contribution scores. They are laid out as `src/<strategic-goal>/<metric-target>/`, each with `main.sh`, its configuration, and `scripts/{get-data,process-data,calc-contrib,utils}/` where needed.
- `docs/specification/<version>/` holds the specification of each version.
- `archive/` holds sample output and `document/` holds background references.
- Generated output is written under `results/` directories. Do not commit it unless the task explicitly asks for it.

## Development Commands

- `./src/software-dependencies/main.sh --owner OWNER --repo REPO` collects dependencies.
- `./src/designated-oss-growth/github-developer-contrib/main.sh -u https://github.com/OWNER/REPO -s 2024-01-01 -un 2024-03-31 -t pr,star` runs a full analysis.
- `./src/designated-oss-growth/github-developer-contrib/main.sh --ratelimit` prints the GitHub API quota.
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

## Testing and Verification

- Run `bash -n` and `shellcheck` on changed scripts, then the narrowest relevant script against a small public repository.
- Validate JSON output with `jq` when a change affects formatting or aggregation.
- If network APIs or authentication are required, document the command that could not be run and the missing prerequisite.
- Avoid changing the documented output schema unless the task requires it.

## Security

- Authenticate with `gh auth login` before running data jobs. Never hardcode tokens; pass secrets through the shell environment.
