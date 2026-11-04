import { createApp } from "../../app";

/**
 * Workersのテスト用の入口。
 * 配信入口の`server.ts`は画面を描画するTanStack Startを含むため、Honoアプリだけを公開する。
 * @see ../../../../vite.config.ts
 */
export default createApp();
