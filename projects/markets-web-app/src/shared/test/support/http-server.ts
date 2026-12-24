import { createServer, type Server } from "node:http";
import { text } from "node:stream/consumers";

/** `fetch`の形の処理を、手元からだけ届くHTTPサーバーとして動かす。 */
export async function serveLocally(
  port: number,
  handle: (request: Request) => Response | Promise<Response>,
): Promise<Server> {
  const server = createServer(async (request, response) => {
    const body = ["GET", "HEAD"].includes(request.method!) ? undefined : await text(request);
    const result = await handle(
      new Request(`http://localhost:${port}${request.url}`, {
        method: request.method,
        headers: Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
        body,
      }),
    );
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(await result.text());
  });
  return listenLocally(server, port);
}

/** ほかの端末から届かないように、このMacの中だけで待ち受ける。 */
export async function listenLocally(server: Server, port: number): Promise<Server> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "localhost", resolve);
  });
  return server;
}
