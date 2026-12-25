import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type AuctionImportPreview,
  auctionImportPreviewSchema,
  importAuctionsRequestSchema,
  previewAuctionImportRequestSchema,
} from "../../../shared/contracts/auction-imports.ts";
import {
  type AuctionVersion,
  auctionVersionSchema,
} from "../../../shared/contracts/auction-inputs.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { importAuctions } from "../../usecases/import-auctions.ts";
import { previewAuctionImport } from "../../usecases/preview-auction-import.ts";
import type { AppEnv } from "../app-env.ts";
import { toAuctionImportPreview } from "../auction-responses.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { parseAuctionCsv } from "../csv/auction-csv.ts";
import {
  completeAfterDisconnect,
  externalRequestTimeout,
} from "../middleware/external-request-middleware.ts";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware.ts";
import { multipartBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * CSV出品の検証と確定のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export const auctionImportRoutes = new Hono<AppEnv>()
  .query(
    "/auctions/import/preview",
    describeRoute({
      operationId: "previewAuctionImport",
      summary: "Validate a CSV file of auctions",
      description:
        "The header uses the field names of createAuctions. Separate multiple items with a semicolon, such as id1:3;id2:2, and multiple URLs with a space.",
      responses: {
        ...documentSuccess(
          200,
          "The auctions to confirm, in the order of the rows.",
          dataResponseSchema(auctionImportPreviewSchema),
        ),
        ...documentProblems("VALIDATION_FAILED", "DEPENDENCY_UNAVAILABLE"),
      },
    }),
    requireCookieSession,
    multipartBody(),
    requestValidator("form", previewAuctionImportRequestSchema),
    externalRequestTimeout,
    completeAfterDisconnect,
    async (c) => {
      const preview = await previewAuctionImport(c.var.dependencies, {
        userId: c.var.viewer.userId,
        rows: parseAuctionCsv(await c.req.valid("form").file.arrayBuffer()),
      });
      return successResponse<AuctionImportPreview>(c, toAuctionImportPreview(preview));
    },
  )
  .post(
    "/auctions/import",
    describeRoute({
      operationId: "importAuctions",
      summary: "Create auctions from a confirmed CSV file",
      description: "Creates all auctions, or none of them if any row is invalid.",
      responses: {
        ...documentSuccess(
          201,
          "The created auctions, in the order of the rows.",
          dataResponseSchema(v.array(auctionVersionSchema)),
        ),
        ...documentProblems("CONFIRMATION_CHANGED", "VALIDATION_FAILED", "DEPENDENCY_UNAVAILABLE"),
      },
    }),
    requireCookieSession,
    multipartBody(),
    requestValidator("form", importAuctionsRequestSchema),
    requireIdempotencyKey,
    completeAfterDisconnect,
    async (c) => {
      const { file, validationHash } = c.req.valid("form");
      const { responseStatus, data } = await importAuctions(c.var.dependencies, {
        userId: c.var.viewer.userId,
        idempotencyKey: c.var.idempotencyKey,
        validationHash,
        rows: parseAuctionCsv(await file.arrayBuffer()),
      });
      return successResponse<AuctionVersion[]>(c, data, responseStatus);
    },
  );
