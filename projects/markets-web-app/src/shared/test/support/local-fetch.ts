/**
 * Workerの外への要求を、手元の偽のサーバーだけに限る。
 * 読み込むと、`globalThis.fetch`を置き換える。
 * GoogleとGitHubへの要求は偽のログインのサーバーへ送り、手元以外への要求は失敗にする。
 * 開発サーバーではWorkerの入口より先に、E2EではWorkerの要求を中継するNode.jsで読み込む。
 */

const LOGIN_ORIGIN = "http://localhost:3003";

const LOGIN_PROVIDER_HOSTS = ["oauth2.googleapis.com", "github.com", "api.github.com"];

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (["localhost", "127.0.0.1"].includes(url.hostname)) return originalFetch(input, init);
  if (!LOGIN_PROVIDER_HOSTS.includes(url.hostname)) {
    throw new TypeError(`Request outside this machine was blocked: ${url.host}`);
  }
  return originalFetch(
    new Request(`${LOGIN_ORIGIN}/${url.hostname}${url.pathname}`, new Request(input, init)),
  );
};
