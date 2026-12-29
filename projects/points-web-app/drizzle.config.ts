import { defineConfig } from "drizzle-kit";

/**
 * D1のマイグレーションを生成する設定。
 * 生成したマイグレーションは`cf d1 migrations apply`で適用する。
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/backend/infrastructure/db/schema/*",
  out: "./src/backend/infrastructure/db/drizzle",
});
