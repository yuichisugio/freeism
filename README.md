# freeism

- [freeism](#freeism)
  - [Language](#language)
  - [Overview](#overview)
  - [Folder structure](#folder-structure)
  - [Release workflow](#release-workflow)
  - [Pre-commit checks](#pre-commit-checks)
  - [Cloudflare credentials for CI](#cloudflare-credentials-for-ci)

## Language

[日本語](docs/README.ja.md) | English(This page)

## Overview

- A monorepo for web apps, analysis tools, and specification documents related to Freeism.

## Folder structure

| Path                                                         | Description                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| [`projects/main-web-app/`](./projects/main-web-app/)         | `freeism.app` portal                                                                             |
| [`projects/docs-web-app/`](./projects/docs-web-app/)         | `docs.freeism.app` Blume documentation site and Freeism specification                            |
| [`docs/`](./docs/)                                           | Markdown for the repository root (this README in Japanese, the Japanese code of conduct, etc.).  |
| [`projects/points-web-app/`](./projects/points-web-app/)     | `points.freeism.app` frontend/backend specs and implementation plan                              |
| [`projects/markets-web-app/`](./projects/markets-web-app/)   | `markets.freeism.app` frontend/backend specs and implementation plan                             |
| [`projects/accounts-web-app/`](./projects/accounts-web-app/) | `accounts.freeism.app` external account linking, ownership verification, and information sharing |
| [`projects/find-contrib/`](./projects/find-contrib/)         | Software that finds contributions and calculates contribution scores                             |

```
freeism/
├── README.md                 # README (English)
├── CODE_OF_CONDUCT.md        # Code of conduct (English)
├── LICENSE                   # License
├── docs/                     # Documentation for this repository
└── projects/                 # Monorepo projects
    ├── docs-web-app/         # Freeism specification
    ├── main-web-app/         # freeism.app portal
    ├── points-web-app/       # points.freeism.app
    ├── markets-web-app/      # markets.freeism.app
    ├── accounts-web-app/     # accounts.freeism.app
    └── find-contrib/         # Finding and scoring contributions
```

## Release workflow

For release-relevant changes, run `pnpm changeset`, select the affected application and semver bump, then add the generated `.changeset/*.md` with a user-facing summary to the usual pull request. After it merges to `main`, Changesets creates or updates a Version PR. Merging that PR finalizes package versions and `CHANGELOG.md` files. Documentation-only, CI-only, and Changesets-configuration changes do not need a Changeset.

This workflow does not publish to npm or create Git tags or GitHub Releases.

## Pre-commit checks

Pre-commit checks run through Vite+ `vp staged`, configured in the `staged` block of a root `vite.config.ts`.
No `staged` rules are configured yet, so no pre-commit check runs.
To add one, run `pnpm add -Dw vite-plus`, create `vite.config.ts` at the root with the rule in `staged`, commit `.vite-hooks/pre-commit` containing `vp staged`, and run `pnpm exec vp hooks enable` in each clone.
Keep `lint` and `fmt` settings in each project's `vite.config.ts`, because `vp check` prefers the root ones.
See the [Japanese README](docs/README.ja.md#コミット前のチェック) for an example.

## Cloudflare credentials for CI

GitHub Actions deployments access Cloudflare with the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets of each GitHub Environment.
Markets uses only the token secret; its account ID is in `projects/markets-web-app/cloudflare.config.ts`.

| Environment          | Workflows                                                                                                                                             | Trigger          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `web-app-staging`    | `accounts-ci.yml`, `markets-deploy.yml`, `cloudflare-test.yml`, `main-docs-cloudflare-test.yml`, `main-web-app-cloudflare-test.yml`                   | Push to `test/*` |
| `web-app-staging`    | `accounts-ci.yml`, `markets-pr.yml`, `points-pr-preview.yml`                                                                                          | Pull request     |
| `web-app-production` | `accounts-ci.yml`, `markets-deploy.yml`, `cloudflare-production.yml`, `main-docs-cloudflare-production.yml`, `main-web-app-cloudflare-production.yml` | Push to `main`   |

Create an Account API Token in the Cloudflare dashboard under Manage account → Account API tokens, with these two resource scopes.
Attach Workers and D1 to the account scope; they have no effect on the zone scope.

| Resource scope                 | Permissions               |
| ------------------------------ | ------------------------- |
| The Freeism Cloudflare account | Workers: Admin, D1: Write |
| Zone `freeism.app`             | Workers Routes: Edit      |

Register the secrets with repository admin rights; `gh secret set` without a value prompts for hidden input.
See the [Japanese README](docs/README.ja.md#ci-の-cloudflare-認証) for the registration and verification commands.
