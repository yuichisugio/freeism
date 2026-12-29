import { Hono } from "hono";
import { basicAuth } from "hono/basic-auth";

interface Bindings {
  ASSETS: { fetch(request: Request): Promise<Response> };
  BASIC_AUTH_USERNAME: string;
  BASIC_AUTH_PASSWORD: string;
}

/**
 * stagingのサイトを、Worker SecretのBasic認証で守る。
 * 本番は静的ファイルだけを配信し、このWorkerを使わない。
 * @see ../../cloudflare.config.ts
 * @see ./server.test.ts
 */
export const app = new Hono<{ Bindings: Bindings }>();

app.use((c, next) =>
  basicAuth({ username: c.env.BASIC_AUTH_USERNAME, password: c.env.BASIC_AUTH_PASSWORD })(c, next),
);
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
