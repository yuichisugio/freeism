import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import * as v from "valibot";

import type {
  AnnouncementContent,
  AnnouncementPreview,
  AnnouncementSendResult,
  SentAnnouncement,
} from "../../shared/contracts/notifications";
import type { PageBody } from "../../shared/contracts/success-body";
import {
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_BODY_MAX_LENGTH,
  ANNOUNCEMENT_TITLE_MAX_LENGTH,
} from "../../shared/schemas/notifications";
import { formatDateTime } from "../i18n/format";
import { useLanguage } from "../i18n/language";
import { formatMessage, type Messages, useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { type PreviewCommit, usePreviewCommit } from "../query/use-preview-commit";
import {
  CompletionNotice,
  ConfirmationPanel,
  FormActions,
  WarningNotice,
} from "./confirmation-panel";
import { RadioFormField, TextFormField } from "./form-fields";
import { LoadState } from "./load-state";
import { CautionNotice, FieldPair, FieldPanel } from "./manage/target-fields";
import { AnnouncementBody, pickLanguage } from "./notification-display";
import { PageNavigation } from "./page-navigation";
import { ProblemMessage } from "./problem-message";
import { EmptyNotice, RowList } from "./row-list";
import { FieldList, ProfileSection } from "./target-display";
import { useUnsavedChanges } from "./unsaved-changes";

/**
 * お知らせの対象。
 * アプリ全体は`targetId`を持たず、OAuthクライアントの`targetId`はClient IDとする。
 */
export type AnnouncementTarget =
  | { targetType: "APP" }
  | { targetType: "EVALUATION_CRITERION" | "POINT_PACKAGE" | "OAUTH_CLIENT"; targetId: string };

/**
 * お知らせの言語。
 */
const LANGUAGES = ["ja", "en"] as const;

/**
 * 1言語のタイトルと本文の入力欄。
 * 空欄はその言語を送らないものとし、文字数の上限だけを入力欄ごとに検査する。
 */
const languageFieldsSchema = v.object({
  title: v.pipe(v.string(), v.maxCodePoints(ANNOUNCEMENT_TITLE_MAX_LENGTH)),
  body: v.pipe(v.string(), v.maxCodePoints(ANNOUNCEMENT_BODY_MAX_LENGTH)),
});

/**
 * お知らせのフォームの入力。
 */
type FormInput = v.InferOutput<typeof formFieldsSchema>;

/**
 * お知らせのフォームの項目。
 */
const formFieldsSchema = v.object({
  audience: v.picklist(ANNOUNCEMENT_AUDIENCES),
  ja: languageFieldsSchema,
  en: languageFieldsSchema,
});

/**
 * 1言語のタイトルと本文のうち、もう一方を入力したときに、指定した項目が空欄でないことを検査する。
 * 誤りは、その項目の入力欄に示す。
 */
function requiredWithPair(language: (typeof LANGUAGES)[number], field: "title" | "body") {
  const pair = field === "title" ? "body" : "title";
  return v.forward(
    v.check(
      (input: FormInput) => input[language][pair] === "" || input[language][field] !== "",
      "REQUIRED",
    ),
    [language, field],
  );
}

/**
 * お知らせのフォームの検証。
 * 少なくとも一方の言語で、タイトルと本文の両方を求め、片方だけの言語は空欄の項目を示す。
 * 入力した言語だけを、確認と送信の`content`にする。
 * 正規化と送信の条件の検査は、サーバーが共通のschemaで行う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
const announcementFormSchema = v.pipe(
  formFieldsSchema,
  requiredWithPair("ja", "title"),
  requiredWithPair("ja", "body"),
  requiredWithPair("en", "title"),
  requiredWithPair("en", "body"),
  v.forward(
    v.check(
      (input) =>
        LANGUAGES.some((language) => input[language].title !== "" || input[language].body !== ""),
      "ANNOUNCEMENT_LANGUAGE_REQUIRED",
    ),
    ["ja", "title"],
  ),
  v.transform(({ audience, ...languages }) => ({
    audience,
    content: Object.fromEntries(
      LANGUAGES.filter((language) => languages[language].title !== "").map((language) => [
        language,
        languages[language],
      ]),
    ) as AnnouncementContent,
  })),
);

/**
 * フォームの初期値。
 * 送信範囲は、人数の少ない共同管理者を既定とする。
 */
const DEFAULT_VALUES: FormInput = {
  audience: "CO_ADMINS",
  ja: { title: "", body: "" },
  en: { title: "", body: "" },
};

/**
 * 確認と送信の要求。
 */
type AnnouncementRequest = AnnouncementTarget & v.InferOutput<typeof announcementFormSchema>;

/**
 * お知らせの送信の操作の状態。
 */
type AnnouncementOperation = PreviewCommit<
  AnnouncementRequest,
  AnnouncementPreview,
  AnnouncementSendResult
>;

/**
 * 送信範囲の名前を返す。
 * アプリ全体の共同管理者は全体管理者、関係ユーザーは利用中の全ユーザーとする。
 */
function audienceLabelsOf(target: AnnouncementTarget, messages: Messages) {
  return target.targetType === "APP"
    ? messages.announcements.appAudiences
    : messages.announcements.audiences;
}

/**
 * お知らせの送信の確定要求の種別。
 * 1画面に複数の対象のフォームを描くため、対象ごとに分け、開き直したときはその対象の送信だけを再開する。
 */
function sendOperationIdOf(target: AnnouncementTarget): string {
  return "targetId" in target
    ? `sendAnnouncement:${target.targetType}:${target.targetId}`
    : `sendAnnouncement:${target.targetType}`;
}

// --------------------------------------------------

/**
 * 管理する対象のお知らせの送信と、送信済みの一覧。
 * 評価軸・パッケージ・OAuthクライアントの管理と、全体管理者のアプリ全体のお知らせで使う。
 * 送信は、対象名と送信先の人数を確認してから`Idempotency-Key`を付けて送り、確認した後に内容が変わっていたら確認し直す。
 * 送信済みの一覧は新しい順に20件ずつ表示し、ページは呼び出し側で持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ../routes/criteria/$evaluationCriterionId/manage-announcements.test.tsx
 */
export function AnnouncementsPanel({
  userId,
  target,
  page,
  onPageChange,
}: Readonly<{
  userId: string;
  target: AnnouncementTarget;
  page: number;
  onPageChange: (page: number) => void;
}>) {
  return (
    <div className="flex flex-col gap-7">
      <AnnouncementForm userId={userId} target={target} />
      <SentAnnouncements target={target} page={page} onPageChange={onPageChange} />
    </div>
  );
}

/**
 * お知らせの入力・確認・送信。
 */
function AnnouncementForm({
  userId,
  target,
}: Readonly<{ userId: string; target: AnnouncementTarget }>) {
  const messages = useMessages();
  const [sent, setSent] = useState<AnnouncementSendResult | null>(null);
  const form = useForm({
    resolver: valibotResolver(announcementFormSchema),
    defaultValues: DEFAULT_VALUES,
  });
  const operation = usePreviewCommit<
    AnnouncementRequest,
    AnnouncementPreview,
    AnnouncementSendResult
  >({
    userId,
    operationId: sendOperationIdOf(target),
    previewPath: "/announcements/preview",
    commitPath: "/announcements",
    onCompleted: (result) => {
      setSent(result);
      form.reset();
    },
  });
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });
  const audienceLabels = audienceLabelsOf(target, messages);

  if (operation.request !== null) {
    return <AnnouncementConfirmation target={target} operation={operation} />;
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setSent(null);
          operation.start({ ...target, ...values });
        })(event)
      }
    >
      {sent !== null && (
        <CompletionNotice
          title={formatMessage(messages.announcements.sent, { count: sent.recipientCount })}
        />
      )}
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
      <FieldPanel>
        <RadioFormField
          control={form.control}
          name="audience"
          label={messages.announcements.audience}
          options={ANNOUNCEMENT_AUDIENCES.map((audience) => ({
            value: audience,
            label: audienceLabels[audience],
          }))}
        />
        <p className="text-[13px] text-muted">{messages.announcements.description}</p>
        <FieldPair>
          {LANGUAGES.map((language) => {
            const languageName = messages.announcements.languages[language];
            return (
              <div key={language} className="flex min-w-0 flex-col gap-4">
                <TextFormField
                  control={form.control}
                  name={`${language}.title`}
                  label={formatMessage(messages.announcements.title, { language: languageName })}
                />
                <TextFormField
                  control={form.control}
                  name={`${language}.body`}
                  label={formatMessage(messages.announcements.body, { language: languageName })}
                  description={messages.announcements.bodyDescription}
                  multiline
                />
              </div>
            );
          })}
        </FieldPair>
      </FieldPanel>
      <FormActions>
        <Button type="submit" isDisabled={operation.commit.isPending}>
          {messages.form.confirm}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * お知らせの確認。
 * 対象名・送信範囲・送信先の人数と、言語ごとのタイトルと本文を示し、本文を送信範囲の全員へ共有することを伝える。
 * 受信者の一覧は表示しない。
 */
function AnnouncementConfirmation({
  target,
  operation,
}: Readonly<{ target: AnnouncementTarget; operation: AnnouncementOperation }>) {
  const messages = useMessages();
  const { preview, commit, request } = operation;
  if (request === null) return null;
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={commit.isPending} onPress={operation.cancel}>
            {messages.form.edit}
          </Button>
          <Button
            isDisabled={preview.data === undefined || preview.isPending}
            isPending={commit.isPending}
            onPress={operation.confirm}
          >
            {messages.announcements.send}
          </Button>
        </>
      }
    >
      {operation.confirmationChanged && <WarningNotice title={messages.form.confirmationChanged} />}
      {preview.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {preview.isError && <ProblemMessage error={preview.error} />}
      {preview.data !== undefined && (
        <FieldList
          layout="summary"
          fields={[
            [messages.announcements.target, preview.data.targetName ?? messages.notifications.app],
            [messages.announcements.audience, audienceLabelsOf(target, messages)[request.audience]],
            [
              messages.announcements.recipientCount,
              formatMessage(messages.announcements.people, {
                count: preview.data.recipientCount,
              }),
            ],
          ]}
        />
      )}
      {LANGUAGES.map((language) => {
        const content = request.content[language];
        return (
          content !== undefined && (
            <section key={language} className="flex flex-col gap-1">
              <h3 className="text-[13px] text-muted">
                {messages.announcements.languages[language]}
              </h3>
              <p className="font-semibold">{content.title}</p>
              <AnnouncementBody text={content.body} />
            </section>
          )
        );
      })}
      <CautionNotice title={messages.announcements.shareNotice} />
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
    </ConfirmationPanel>
  );
}

/**
 * 送信済みのお知らせの一覧。
 * 新しい順に、選択中の言語のタイトル・送信範囲・送信先の人数・送信日時・送信者を表示し、本文は開いて読む。
 */
function SentAnnouncements({
  target,
  page,
  onPageChange,
}: Readonly<{ target: AnnouncementTarget; page: number; onPageChange: (page: number) => void }>) {
  const messages = useMessages();
  const language = useLanguage();
  const announcements = useQuery(
    apiQueryOptions<PageBody<SentAnnouncement>>({
      path: "/announcements",
      body: { ...target, page: page === 1 ? undefined : page },
      access: "session",
      keepPreviousPage: true,
    }),
  );
  const audienceLabels = audienceLabelsOf(target, messages);
  return (
    <ProfileSection title={messages.announcements.sentTitle}>
      <LoadState
        query={announcements}
        isEmpty={({ data }) => data.length === 0}
        empty={<EmptyNotice>{messages.announcements.sentEmpty}</EmptyNotice>}
      >
        {({ data, meta }) => (
          <>
            <RowList>
              {data.map((announcement) => {
                const content = pickLanguage(announcement.content, language);
                return (
                  <li
                    key={announcement.announcementId}
                    className="flex flex-col gap-1 px-4.5 py-3.5"
                  >
                    <details>
                      <summary className="cursor-pointer font-semibold wrap-anywhere">
                        {content?.title}
                      </summary>
                      {content !== undefined && <AnnouncementBody text={content.body} />}
                    </details>
                    <p className="text-[13px] wrap-anywhere text-muted">
                      {formatMessage(messages.announcements.sentDetail, {
                        sentAt: formatDateTime(announcement.createdAt),
                        audience: audienceLabels[announcement.audience],
                        people: formatMessage(messages.announcements.people, {
                          count: announcement.recipientCount,
                        }),
                        sender: announcement.senderUserId,
                      })}
                    </p>
                  </li>
                );
              })}
            </RowList>
            <PageNavigation meta={meta} onChange={onPageChange} />
          </>
        )}
      </LoadState>
    </ProfileSection>
  );
}
