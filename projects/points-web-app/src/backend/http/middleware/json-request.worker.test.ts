import { describe, expect, it } from "vite-plus/test";

import { googleLogin, signInWith } from "../../test/support/oauth-login";
import { probeWorker } from "../../test/support/probe-api";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";

/**
 * JSON本文の形式・容量・入力値の検査、未対応メソッド、QUERY、`Idempotency-Key`の要求を、確認用の経路で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
describe("JSON本文の検査", () => {
  it("Content-Typeがない要求は、400 MALFORMED_REQUEST で拒否する", async () => {
    const browser = await signInToProbe();

    // 文字列の本文は`text/plain`が自動で付くため、バイト列で送る。
    const response = await browser.fetch("/api/v1/probe/notes", {
      method: "POST",
      headers: { "idempotency-key": crypto.randomUUID() },
      body: new TextEncoder().encode(JSON.stringify(validNote())),
    });

    await expectProblem(response, 400, "MALFORMED_REQUEST");
  });

  it("JSON以外の本文形式は、415 CONTENT_TYPE_UNSUPPORTED で拒否する", async () => {
    const browser = await signInToProbe();

    const response = await postNote(browser, "text,amount\nmemo,1", { "content-type": "text/csv" });

    await expectProblem(response, 415, "CONTENT_TYPE_UNSUPPORTED");
  });

  it("構文が壊れたJSONは、400 MALFORMED_REQUEST で拒否する", async () => {
    const browser = await signInToProbe();

    const response = await postNote(browser, '{"text":');

    await expectProblem(response, 400, "MALFORMED_REQUEST");
  });

  it("入力値の誤りは、入れ子の項目をドット区切りにした field とともに 422 で返す", async () => {
    const browser = await signInToProbe();

    const response = await postNote(
      browser,
      JSON.stringify({ text: "", recipient: { amount: 1 } }),
    );

    expect(response.status).toBe(422);
    const problem = await response.json<{ code: string; errors: Record<string, unknown>[] }>();
    expect(problem.code).toBe("VALIDATION_FAILED");
    expect(problem.errors.map((error) => error.field)).toEqual(["text", "recipient.amount"]);
    for (const error of problem.errors) {
      expect(error).toEqual({
        field: expect.any(String),
        code: expect.stringMatching(/^[A-Z][A-Z_]*$/),
        message: expect.any(String),
      });
    }
  });

  it("charsetなどのパラメーターを付けたJSONも受け付ける", async () => {
    const browser = await signInToProbe();

    const response = await postNote(browser, JSON.stringify(validNote()), {
      "content-type": "Application/JSON; charset=UTF-8",
    });

    expect(response.status).toBe(201);
  });

  it("64KiBを超える本文は、解析する前に 413 REQUEST_BODY_TOO_LARGE で拒否する", async () => {
    const browser = await signInToProbe();

    const response = await postNote(
      browser,
      JSON.stringify({ ...validNote(), text: "a".repeat(65_536) }),
    );

    await expectProblem(response, 413, "REQUEST_BODY_TOO_LARGE");
  });
});

describe("HTTPメソッド", () => {
  it("経路にないメソッドは、利用できるメソッドを Allow で示して 405 を返す", async () => {
    const browser = await signInToProbe();

    const response = await browser.fetch("/api/v1/probe/notes", { method: "PUT" });

    await expectProblem(response, 405, "METHOD_NOT_ALLOWED");
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("QUERYはJSON本文で条件を受け取り、対応する問い合わせ形式を Accept-Query で示す", async () => {
    const browser = await signInToProbe();

    const response = await browser.fetch("/api/v1/probe/notes/search", {
      method: "QUERY",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keyword: "memo" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("accept-query")).toBe("application/json");
    expect(await response.json()).toEqual({
      data: { keyword: "memo" },
      meta: { requestId: response.headers.get("x-request-id") },
    });
  });
});

describe("Idempotency-Keyの要求", () => {
  it("Idempotency-Keyがない確定の要求は、400 IDEMPOTENCY_KEY_REQUIRED で拒否する", async () => {
    const browser = await signInToProbe();

    const response = await browser.postJson("/api/v1/probe/notes", validNote());

    await expectProblem(response, 400, "IDEMPOTENCY_KEY_REQUIRED");
  });

  it("255文字までのIdempotency-Keyを受け付け、256文字以上は 400 で拒否する", async () => {
    const browser = await signInToProbe();
    const body = JSON.stringify(validNote());

    const accepted = await postNote(browser, body, { "idempotency-key": "k".repeat(255) });
    const rejected = await postNote(browser, body, { "idempotency-key": "k".repeat(256) });

    expect(accepted.status).toBe(201);
    await expectProblem(rejected, 400, "MALFORMED_REQUEST");
  });
});

// --------------------------------------------------

/**
 * 確認用の経路を持つPoints APIへ、新しいGoogleアカウントの本人としてログインする。
 */
async function signInToProbe(): Promise<TestBrowser> {
  const browser = createTestBrowser(probeWorker);
  await signInWith(browser, googleLogin());
  return browser;
}

/**
 * 入力の条件を満たす確認用の更新の本文。
 */
function validNote() {
  return { text: "memo", recipient: { amount: "1.25" } };
}

/**
 * 確認用の更新を、指定した本文とヘッダーで送る。
 * 指定がなければJSONの本文形式と新しいIdempotency-Keyを付ける。
 */
function postNote(
  browser: TestBrowser,
  body: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return browser.fetch("/api/v1/probe/notes", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID(),
      ...headers,
    },
    body,
  });
}

/**
 * 応答が、指定した状態コードとコードのProblem Detailsであることを確かめる。
 */
async function expectProblem(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(await response.json()).toMatchObject({ status, code });
}
