import { describe, expect, it } from "vite-plus/test";

import { signInAsNewUser } from "../../test/support/oauth-login";
import { probeWorker } from "../../test/support/probe-api";
import { CSV_FILE_MAX_BYTES, CSV_FORM_MAX_BYTES } from "./multipart-body-middleware";

const BOUNDARY = "points-test-boundary";

/**
 * 区切り情報を固定した、`file`と埋め草の項目`padding`の本文を、全体が`totalBytes`になるように作る。
 */
function multipartOfSize(totalBytes: number): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const head =
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="rows.csv"\r\n` +
    `Content-Type: text/csv\r\n\r\na,b\n1,2\r\n` +
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="padding"\r\n\r\n`;
  const tail = `\r\n--${BOUNDARY}--\r\n`;
  const paddingBytes = totalBytes - encoder.encode(head + tail).length;
  return encoder.encode(head + "x".repeat(paddingBytes) + tail);
}

/**
 * CSVのファイルを入れたフォームを作る。
 */
function formOf(file: File | null, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  if (file !== null) form.append("file", file);
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

/**
 * 応答がProblem Detailsで、指定した状態とコードであることを確かめる。
 */
async function expectProblem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toContain("application/problem+json");
  expect(await response.json()).toMatchObject({ status, code });
}

/**
 * CSVのmultipart本文の形式・容量・項目の検査を、確認用の経路で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 */
describe("CSVのmultipart本文の検査", () => {
  it("QUERYの検証要求を受け付け、Accept-Query で multipart/form-data を示す", async () => {
    const { browser } = await signInAsNewUser(probeWorker);

    const response = await browser.fetch("/api/v1/probe/csv/preview", {
      method: "QUERY",
      body: formOf(new File(["a,b\n1,2"], "rows.csv", { type: "text/csv" })),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("accept-query")).toBe("multipart/form-data");
    expect(await response.json()).toMatchObject({ data: { size: 7 } });
  });

  it("Content-Typeがない要求は、400 MALFORMED_REQUEST で拒否する", async () => {
    const { browser } = await signInAsNewUser(probeWorker);

    const response = await browser.fetch("/api/v1/probe/csv/preview", {
      method: "QUERY",
      body: new TextEncoder().encode("a,b\n1,2"),
    });

    await expectProblem(response, 400, "MALFORMED_REQUEST");
  });

  it.each([
    ["multipart以外", "text/csv"],
    ["boundaryのないmultipart", "multipart/form-data"],
  ])("%sの本文は、415 CONTENT_TYPE_UNSUPPORTED で拒否する", async (_, contentType) => {
    const { browser } = await signInAsNewUser(probeWorker);

    const response = await browser.fetch("/api/v1/probe/csv/preview", {
      method: "QUERY",
      headers: { "content-type": contentType },
      body: "a,b\n1,2",
    });

    await expectProblem(response, 415, "CONTENT_TYPE_UNSUPPORTED");
  });

  it("5MiBちょうどのファイルを受け付け、1バイト超えるファイルは 413 REQUEST_BODY_TOO_LARGE で拒否する", async () => {
    const { browser } = await signInAsNewUser(probeWorker);
    const send = (size: number) =>
      browser.fetch("/api/v1/probe/csv/preview", {
        method: "QUERY",
        body: formOf(new File([new Uint8Array(size)], "rows.csv")),
      });

    const atLimit = await send(CSV_FILE_MAX_BYTES);
    expect(atLimit.status).toBe(200);
    expect(await atLimit.json()).toMatchObject({ data: { size: CSV_FILE_MAX_BYTES } });

    await expectProblem(await send(CSV_FILE_MAX_BYTES + 1), 413, "REQUEST_BODY_TOO_LARGE");
  });

  it("区切り情報を含む本文全体は上限ちょうどまで受け付け、1バイト超えると解析する前に 413 で拒否する", async () => {
    const { browser } = await signInAsNewUser(probeWorker);
    const send = (size: number) =>
      browser.fetch("/api/v1/probe/csv/preview", {
        method: "QUERY",
        headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
        body: multipartOfSize(size),
      });

    expect((await send(CSV_FORM_MAX_BYTES)).status).toBe(200);
    await expectProblem(await send(CSV_FORM_MAX_BYTES + 1), 413, "REQUEST_BODY_TOO_LARGE");
  });

  it("file がない要求は、file の REQUIRED で 422 とする", async () => {
    const { browser } = await signInAsNewUser(probeWorker);

    const response = await browser.fetch("/api/v1/probe/csv/preview", {
      method: "QUERY",
      body: formOf(null, { other: "x" }),
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ field: "file", code: "REQUIRED" }],
    });
  });

  it("確定は file と 16進数64文字の validationHash を受け付け、形式の違う validationHash を 422 とする", async () => {
    const { browser } = await signInAsNewUser(probeWorker);
    const file = new File(["a,b\n1,2"], "rows.csv", { type: "text/csv" });
    const validationHash = "0".repeat(64);

    const accepted = await browser.fetch("/api/v1/probe/csv", {
      method: "POST",
      body: formOf(file, { validationHash }),
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ data: { size: 7, validationHash } });

    const rejected = await browser.fetch("/api/v1/probe/csv", {
      method: "POST",
      body: formOf(file, { validationHash: "Z".repeat(64) }),
    });
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({
      errors: [{ field: "validationHash", code: "REGEX" }],
    });
  });
});
