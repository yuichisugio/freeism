import {
  createIdempotencyResult,
  type IdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { toRfc3339 } from "../../domain/time/rfc3339";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type AnnouncementDependencies,
  type AnnouncementRequest,
  planAnnouncement,
} from "./plan-announcement";

/**
 * 送信したお知らせの応答と、再送に返す結果の本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 */
export interface AnnouncementResultData {
  announcementId: string;
  recipientCount: number;
  createdAt: string;
}

/**
 * 確認した内容で、お知らせを受信者へ送信する。
 * 管理権限・対象範囲・人数・本文を確かめ直した確認内容が`validationHash`と違うか、数えた後に人数が変われば`CONFIRMATION_CHANGED`とする。
 * お知らせ・受信者ごとの通知・冪等性の結果を1回のbatchで確定し、同じキーの再送には保存した結果を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 * @see ../../http/routes/announcement-routes.worker.test.ts
 */
export async function sendAnnouncement(
  dependencies: AnnouncementDependencies & {
    idempotency: IdempotencyDependencies;
    logWriter: LogWriter;
    clock: () => number;
  },
  {
    request,
    actorId,
    validationHash,
    idempotentRequest,
    audit,
  }: {
    request: AnnouncementRequest;
    actorId: string;
    validationHash: string;
    idempotentRequest: IdempotentRequest;
    audit: AuditContext;
  },
): Promise<IdempotencyResult<AnnouncementResultData>> {
  return executeIdempotently(dependencies.idempotency, idempotentRequest, {
    execute: () =>
      runAudited(
        dependencies.logWriter,
        { ...audit, operation: "sendAnnouncement", resourceType: "ANNOUNCEMENT" },
        async () => {
          const committedAt = dependencies.clock();
          const planned = await planAnnouncement(dependencies, {
            request,
            actorId,
            at: committedAt,
          });
          if (planned.validationHash !== validationHash) {
            throw new UsecaseError("CONFIRMATION_CHANGED");
          }
          const { target, audience, content, recipientCount } = planned.confirmation;
          const announcementId = createPrefixedId("ann");
          const result = createIdempotencyResult<AnnouncementResultData>({
            scope: idempotentRequest.scope,
            requestHash: idempotentRequest.requestHash,
            status: 201,
            resultId: announcementId,
            data: { announcementId, recipientCount, createdAt: toRfc3339(committedAt) },
            committedAt,
            followUpPending: false,
            inputPending: false,
          });
          const outcome = await dependencies.announcements.send(
            {
              id: announcementId,
              target,
              audience,
              content,
              senderUserId: actorId,
              recipientCount,
              createdAt: committedAt,
            },
            result,
          );
          if (outcome === "RECIPIENTS_CHANGED") throw new UsecaseError("CONFIRMATION_CHANGED");
          return result;
        },
      ),
  });
}
