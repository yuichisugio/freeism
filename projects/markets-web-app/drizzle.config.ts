import { defineConfig } from "drizzle-kit";

/**
 * D1のマイグレーションを生成する設定。
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/backend/infrastructure/db/schema/*",
  out: "./src/backend/infrastructure/db/drizzle",
});
