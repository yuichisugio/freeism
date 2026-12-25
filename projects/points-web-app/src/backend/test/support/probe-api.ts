import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as v from "valibot";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { createApiApp } from "../../http/api-app";
import type { V1Env } from "../../http/api-env";
import { auditContextOf } from "../../http/audit-context";
import { requireIdempotencyKey } from "../../http/middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../../http/middleware/json-body-middleware";
import {
  csvCommitFormSchema,
  csvPreviewFormSchema,
  csvValidationHook,
  multipartBody,
} from "../../http/middleware/multipart-body-middleware";
import { requestValidator } from "../../http/openapi";
import { successResponse } from "../../http/success-response";
import { withCountedD1 } from "../../infrastructure/db/counting-d1-database";
import { saveIdempotencyResultQueries } from "../../infrastructure/db/repositories/d1-idempotency-result-repository";
import { user } from "../../infrastructure/db/schema/auth";
import { createIdempotencyDependencies } from "../../infrastructure/idempotency-dependencies";
import { structuredLogWriter } from "../../infrastructure/observability/structured-log-writer";
import { executeIdempotently } from "../../usecases/idempotency/execute-idempotently";
import type { TestWorker } from "./test-browser";

/**
 * 確認用の更新APIが受け付ける本文。
 * 入れ子の項目の入力エラーを確かめるため、`recipient.amount`を持つ。
 */
const probeNoteSchema = v.object({
  text: v.pipe(v.string(), v.minLength(1)),
  recipient: v.object({ amount: v.string() }),
});

/**
 * 確認用の取得APIが受け付ける本文。
 */
const probeSearchSchema = v.object({ keyword: v.optional(v.string()) });

/**
 * Points独自APIの共通処理を、業務のAPIと同じ組み立てで確かめるための経路。
 * 更新は、本人の`user.description`へ本文の`text`を書き足す業務変更と、冪等性の結果を同じbatchで確定する。
 * 二重に実行されると`text`が重ねて書き足されるため、再送で業務処理を繰り返していないことを保存内容で確かめられる。
 * `/probe/csv/preview`・`/probe/csv`は、CSVのフォームを検証して、受け取ったファイルの大きさを返す。
 * `/probe/failures`は、想定外の例外を投げる。
 */
const probeRoutes = new Hono<V1Env>()
  .post(
    "/probe/notes",
    jsonBody(),
    requestValidator("json", probeNoteSchema, validationHook),
    requireIdempotencyKey,
    async (c) => {
      const input = c.req.valid("json");
      const userId = c.var.sessionUser?.id ?? "";
      const db = drizzle(c.env.DB);
      const scope = {
        owner: { userId },
        operation: "TRANSFER_COMMIT",
        idempotencyKey: c.var.idempotencyKey,
      } as const;
      const now = Date.now();
      const requestHash = await hashCanonicalJson(input);
      const result = await executeIdempotently(
        createIdempotencyDependencies(c.env, auditContextOf(c)),
        { scope, requestHash, now },
        {
          execute: async () => {
            const created = createIdempotencyResult({
              scope,
              requestHash,
              status: 201,
              resultId: null,
              data: { text: input.text },
              committedAt: now,
              followUpPending: false,
              inputPending: false,
            });
            await db.batch([
              ...saveIdempotencyResultQueries(db, created),
              db
                .update(user)
                .set({ description: sql`${user.description} || ${input.text}` })
                .where(eq(user.id, userId)),
            ]);
            return created;
          },
        },
      );
      return successResponse(c, result.data, result.status);
    },
  )
  .query(
    "/probe/notes/search",
    jsonBody(),
    requestValidator("json", probeSearchSchema, validationHook),
    (c) => successResponse(c, { keyword: c.req.valid("json").keyword ?? null }),
  )
  .query(
    "/probe/csv/preview",
    multipartBody(),
    requestValidator("form", csvPreviewFormSchema, csvValidationHook),
    (c) => successResponse(c, { size: c.req.valid("form").file.size }),
  )
  .post(
    "/probe/csv",
    multipartBody(),
    requestValidator("form", csvCommitFormSchema, csvValidationHook),
    (c) => {
      const { file, validationHash } = c.req.valid("form");
      return successResponse(c, { size: file.size, validationHash });
    },
  )
  .get("/probe/failures", () => {
    throw new Error("unexpected failure with internal details");
  });

const probeApp = createApiApp(probeRoutes, { logWriter: structuredLogWriter });

/**
 * 確認用の経路を加えたPoints APIへ、要求を送る。
 * 配信入口と同じく、D1の呼び出しを数えるD1へ替えた環境を渡す。
 */
export const probeWorker: TestWorker = {
  fetch: async (request) => probeApp.fetch(request, withCountedD1(env), createExecutionContext()),
};
