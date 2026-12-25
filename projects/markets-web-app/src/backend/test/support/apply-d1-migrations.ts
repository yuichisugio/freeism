import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

declare global {
  namespace Cloudflare {
    interface Env {
      /** `vite.config.ts`が`readD1Migrations()`で読み込んで渡すマイグレーション。 */
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

// Workersのテストファイルごとに、D1へ全マイグレーションを適用する。
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
