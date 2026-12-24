import { Hono } from "hono";

/**
 * APIのHonoアプリを組み立てる。
 * ユースケースと外側の実装をつなぐのは、このファイルだけとする。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#フォルダ構成
 */
export function createApp() {
  return new Hono<{ Bindings: Env }>();
}
