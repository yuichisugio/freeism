import {
  type AnnouncementConfirmation,
  type AnnouncementTarget,
  announcementValidationHashOf,
} from "../../domain/notifications/announcement";
import type {
  AnnouncementAudience,
  AnnouncementContent,
  NotificationTargetType,
} from "../../domain/notifications/notification";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "../evaluation-criteria/find-managed-evaluation-criterion";
import {
  findManagedOAuthClient,
  type OAuthClientManagementDependencies,
} from "../oauth-clients/find-managed-oauth-client";
import type { AnnouncementRepository } from "../ports/announcement-repository";
import type { UserRepository } from "../ports/user-repository";
import {
  findManagedPointPackage,
  type PointPackageManagementDependencies,
} from "../point-packages/find-managed-point-package";
import { UsecaseError } from "../usecase-error";

/**
 * お知らせの操作が、対象の管理権限と受信者を確かめるために使う保存先。
 */
export type AnnouncementDependencies = EvaluationCriterionManagementDependencies &
  PointPackageManagementDependencies &
  Pick<OAuthClientManagementDependencies, "oauthClients"> & {
    users: Pick<UserRepository, "isAppAdmin">;
    announcements: AnnouncementRepository;
  };

/**
 * 要求で指定するお知らせの対象。
 * `targetId`は、アプリ全体では持たず、ほかの対象では持つ。
 */
export interface AnnouncementTargetRequest {
  targetType: NotificationTargetType;
  targetId?: string;
}

/**
 * 確認と送信で共通の要求。
 * `content`は、正規化した言語ごとのタイトルと本文とする。
 */
export type AnnouncementRequest = AnnouncementTargetRequest & {
  audience: AnnouncementAudience;
  content: AnnouncementContent;
};

// --------------------------------------------------

/**
 * 操作者が管理するお知らせの対象と、操作者が閲覧できる対象名を返す。
 * アプリ全体は`appAdmin`でなければ`PERMISSION_DENIED`とし、対象名を`null`とする。
 * 評価軸・パッケージは、存在しないか管理できない非公開の対象を`RESOURCE_NOT_FOUND`、管理できない公開の対象を`PERMISSION_DENIED`とする。
 * OAuthクライアントは公開・非公開を区別しないため、存在しない対象を`RESOURCE_NOT_FOUND`、管理できない対象を`PERMISSION_DENIED`とし、対象名を同意画面で公開するアプリ名とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export async function findManagedAnnouncementTarget(
  dependencies: AnnouncementDependencies,
  { targetType, targetId, actorId }: AnnouncementTargetRequest & { actorId: string },
): Promise<{ target: AnnouncementTarget; targetName: string | null }> {
  switch (targetType) {
    case "APP":
      if (!(await dependencies.users.isAppAdmin(actorId))) {
        throw new UsecaseError("PERMISSION_DENIED");
      }
      return { target: { type: "APP" }, targetName: null };
    case "EVALUATION_CRITERION": {
      const { criterion } = await findManagedEvaluationCriterion(dependencies, {
        id: targetId!,
        actorId,
      });
      return { target: { type: targetType, id: criterion.id }, targetName: criterion.name };
    }
    case "POINT_PACKAGE": {
      const { pointPackage } = await findManagedPointPackage(dependencies, {
        id: targetId!,
        actorId,
      });
      return { target: { type: targetType, id: pointPackage.id }, targetName: pointPackage.name };
    }
    case "OAUTH_CLIENT": {
      const { client } = await findManagedOAuthClient(dependencies, {
        clientId: targetId!,
        actorId,
      });
      return { target: { type: targetType, id: client.clientId }, targetName: client.name };
    }
  }
}

/**
 * 操作者の管理権限を確かめ、時刻`at`の関係で受信者を数えて、確認内容と検証値を返す。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 */
export async function planAnnouncement(
  dependencies: AnnouncementDependencies,
  { request, actorId, at }: { request: AnnouncementRequest; actorId: string; at: number },
): Promise<{ confirmation: AnnouncementConfirmation; validationHash: string }> {
  const { target, targetName } = await findManagedAnnouncementTarget(dependencies, {
    ...request,
    actorId,
  });
  const confirmation: AnnouncementConfirmation = {
    target,
    audience: request.audience,
    targetName,
    recipientCount: await dependencies.announcements.countRecipients(target, request.audience, at),
    content: request.content,
  };
  return { confirmation, validationHash: await announcementValidationHashOf(confirmation) };
}
