import { defineConfig } from "drizzle-kit";

/**
 * D1のマイグレーションを生成する設定。
 * 生成したマイグレーションは`wrangler.jsonc`の`migrations_dir`から適用する。
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/backend/infrastructure/db/schema/*",
  out: "./src/backend/infrastructure/db/drizzle",
});
