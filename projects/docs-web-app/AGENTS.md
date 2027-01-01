# Repository Guidelines

## Project Structure & Module Organization

This project contains the Freeism documentation site. Canonical Markdown sources live under `src/`: `freeism.{ja,en}.md` contains the main documents, `note/` contains localized notes, and `readme/` contains the Japanese README. Astro pages live under `src/pages/`, with Blume configuration in `blume.config.ts`. The site specification is `docs/specification/v2.1/main.ja.md`. GitHub Actions workflows are in the repository root under `.github/workflows/`.

## Build, Test, and Development Commands

- `pnpm install`: install dependencies for the root workspace, including this documentation package.
- `pnpm --filter docs-web-app lint`: run textlint with the project's `.textlintrc` rules.
- `pnpm --filter docs-web-app check`: run Astro and TypeScript diagnostics, and validate internal links.
- `pnpm --filter docs-web-app test`: run the package's current test entry point.
- `pnpm --filter docs-web-app build`: build the static documentation site.

Use `pnpm --filter docs-web-app dev` to run the local Astro development server.

## Coding Style & Naming Conventions

Use Markdown for canonical content and TypeScript/Astro for the site implementation. Keep Japanese prose in `ですます` style unless a document intentionally uses another tone. Follow `.textlintrc`: prefer Japanese technical-writing rules, keep sentences concise, use `。` as the Japanese period, and preserve spacing between half-width and full-width text. Use lowercase, descriptive directory names. Keep language variants explicit with suffixes like `.ja.md` and `.en.md`.

## Testing Guidelines

Vitest tests verify the canonical document structure, the Cloudflare configuration, and the staging Basic authentication. For documentation-site changes, run `pnpm --filter docs-web-app test`, `lint`, `check`, and `build` before committing.

## Commit & Pull Request Guidelines

Write commit messages in Japanese as `type(docs): summary`, for example `docs(docs): freeism.ja.mdの誤字を直す`. Use `docs` for the canonical text, and `feat`, `fix`, `refactor`, or `chore` for the site. Pull requests should describe the changed documents and list the commands run. Include screenshots when the layout, tables, or diagrams change. Link related issues when available.

## Security & Configuration Tips

Do not commit generated output such as `dist/` and `.blume/`. Keep workflow secrets out of the repository; the deploy workflows read the Cloudflare credentials from GitHub Actions secrets.

## Staging Basic Authentication

`https://staging.docs.freeism.app/` requires Basic authentication for every request. The credentials are the `BASIC_AUTH_USERNAME` and `BASIC_AUTH_PASSWORD` secrets of the `docs-web-app-staging` Worker, and later deployments keep them. Register them before the first automatic deployment from a `test/*` branch. To register or change them, run the following in zsh from `projects/docs-web-app`:

```zsh
SECRETS=$(mktemp)
read -r "BASIC_AUTH_USERNAME?Basic auth username: "
read -rs "BASIC_AUTH_PASSWORD?Basic auth password: "
export BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
jq -n '{BASIC_AUTH_USERNAME: env.BASIC_AUTH_USERNAME, BASIC_AUTH_PASSWORD: env.BASIC_AUTH_PASSWORD}' > "$SECRETS"
unset BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
pnpm build
pnpm deploy:staging --secrets-file "$SECRETS"
rm "$SECRETS"
```
