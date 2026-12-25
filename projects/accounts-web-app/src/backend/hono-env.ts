/**
 * Honoアプリで共有するBindingsの型。
 * `cloudflare.config.ts`から生成する`Env`を使う。
 */
export type Bindings = Env;

/**
 * Honoアプリの環境型。
 */
export type AppEnv = {
  Bindings: Bindings;
};
