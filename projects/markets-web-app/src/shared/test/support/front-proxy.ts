import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, request as sendRequest, type Server } from "node:http";
import { type Duplex, pipeline } from "node:stream";
import { text } from "node:stream/consumers";

import { listenLocally } from "./http-server.ts";
import { APP_ORIGIN, LOGIN_ORIGIN } from "./local-env.ts";

/** ブラウザで開くGoogleとGitHubの認可の画面と、代わりに開く偽の画面。 */
const AUTHORIZATION_URLS = {
  "https://accounts.google.com/o/oauth2/v2/auth": `${LOGIN_ORIGIN}/google/authorize`,
  "https://github.com/login/oauth/authorize": `${LOGIN_ORIGIN}/github/authorize`,
};

/** 認可の画面のURLを返す、Better Authの経路。 */
const OAUTH_START_PATHS = ["/api/auth/sign-in/social", "/api/auth/link-social"];

/**
 * `localhost:3001`で受けた要求を、`targetPort`で動くアプリへ渡す。
 * `{名前}.localhost:3001`で開くと、名前ごとにCookieが分かれ、別々の利用者で同時にログインできる。
 * アプリには、どの名前で開いても`localhost:3001`への要求として渡す。
 */
export async function startFrontProxy(targetPort: number): Promise<Server> {
  const server = createServer(async (incoming, response) => {
    const browserOrigin = `http://${incoming.headers.host}`;
    const isOAuthStart = OAUTH_START_PATHS.includes(incoming.url!.split("?")[0]!);
    let upstream: IncomingMessage;
    try {
      // 本文の戻り先のURLも、アプリが許可するoriginへそろえる。
      const body = isOAuthStart
        ? (await text(incoming)).replaceAll(browserOrigin, APP_ORIGIN)
        : undefined;
      upstream = await forward(incoming, targetPort, body);
    } catch {
      // 画面の移動で閉じた接続か、起動中のアプリへの要求には、応答せずに切る。
      response.destroy();
      return;
    }
    // 応答を待つ間に、画面の移動で接続が閉じている。
    if (response.destroyed) {
      upstream.destroy();
      return;
    }
    const { headers } = upstream;
    if (headers.location) headers.location = headers.location.replace(APP_ORIGIN, browserOrigin);
    if (!isOAuthStart || !headers["content-type"]?.includes("json")) {
      response.writeHead(upstream.statusCode!, headers);
      // どちらかが途中で切れたら、もう一方も閉じる。
      pipeline(upstream, response, () => {});
      return;
    }
    const body = replaceAuthorizationUrl(await text(upstream), browserOrigin);
    delete headers["content-length"];
    delete headers["transfer-encoding"];
    delete headers.location;
    response.writeHead(upstream.statusCode!, headers).end(body);
  });
  server.on("upgrade", (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
    const upstream = sendRequest(toRequestOptions(incoming, targetPort));
    // アプリの応答を待つ間と拒否した後に、画面が接続を切っても、サーバーを止めない。
    socket.on("error", () => upstream.destroy());
    upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
      const lines = Object.entries(response.headers).map(
        ([name, value]) => `${name}: ${String(value)}`,
      );
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
      socket.write(upstreamHead);
      upstreamSocket.write(head);
      upstreamSocket.on("error", () => socket.destroy()).pipe(socket);
      socket.on("error", () => upstreamSocket.destroy()).pipe(upstreamSocket);
    });
    upstream.on("response", (response) => {
      socket.end(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n\r\n`);
    });
    upstream.on("error", () => socket.destroy());
    upstream.end();
  });
  return listenLocally(server, Number(new URL(APP_ORIGIN).port));
}

function toRequestOptions({ url, method, headers }: IncomingMessage, targetPort: number) {
  const browserOrigin = `http://${headers.host}`;
  return {
    host: "127.0.0.1",
    port: targetPort,
    path: url,
    method,
    headers: {
      ...headers,
      host: new URL(APP_ORIGIN).host,
      "cf-connecting-ip": toClientIp(headers.host!),
      ...(headers.origin === browserOrigin && { origin: APP_ORIGIN }),
      ...(headers.referer && { referer: headers.referer.replace(browserOrigin, APP_ORIGIN) }),
    },
  };
}

/** 回数制限の枠が名前ごとに分かれるように、開いた名前から決まる接続元IPを返す。 */
function toClientIp(host: string): string {
  return `10.0.${createHash("sha256").update(host).digest().subarray(0, 2).join(".")}`;
}

/** 要求をアプリへ渡し、応答を返す。`body`を渡すと、本文を置き換える。 */
function forward(
  incoming: IncomingMessage,
  targetPort: number,
  body?: string,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const options = toRequestOptions(incoming, targetPort);
    if (body === undefined) {
      incoming.pipe(sendRequest(options, resolve).on("error", reject));
      return;
    }
    // 応答の本文も読み替えるため、圧縮せずに受け取る。
    const headers = {
      ...options.headers,
      "accept-encoding": "identity",
      "content-length": Buffer.byteLength(body),
    };
    sendRequest({ ...options, headers }, resolve)
      .on("error", reject)
      .end(body);
  });
}

/** 応答の認可の画面のURLを偽の画面へ替え、開いたoriginへ戻るための値を加える。 */
function replaceAuthorizationUrl(body: string, browserOrigin: string): string {
  const { url, ...rest } = JSON.parse(body);
  if (!url) return body;
  const authorizationUrl = new URL(url);
  const page = `${authorizationUrl.origin}${authorizationUrl.pathname}`;
  const replaced = new URL(AUTHORIZATION_URLS[page as keyof typeof AUTHORIZATION_URLS] ?? page);
  replaced.search = authorizationUrl.search;
  replaced.searchParams.set("return_origin", browserOrigin);
  return JSON.stringify({ url: replaced.href, ...rest });
}
