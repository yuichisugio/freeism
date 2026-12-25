import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import * as v from "valibot";

import type {
  Announcement,
  AnnouncementPreview,
  SentAnnouncement,
} from "../../../shared/contracts/announcements.ts";
import { announcementContentSchema } from "../../../shared/schemas/announcement.ts";
import { ConfirmPanel } from "../../components/confirm-panel.tsx";
import { DateTime } from "../../components/date-time.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { FormTextField, SubmitButton, useValidatedForm } from "../../components/form.tsx";
import { Notice } from "../../components/notice.tsx";
import { AnnouncementBody } from "../../components/notifications/announcement-text.tsx";
import { PagedResult } from "../../components/paged-result.tsx";
import { PageHeading, Section, SummaryList } from "../../components/panel.tsx";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { adminMessages } from "../../i18n/messages/admin-messages.ts";
import { pageQuery } from "../../query/api-query.ts";
import { useConfirmation } from "../../query/use-confirmation.ts";
import { searchPage } from "../../search-params.ts";

export const Route = createFileRoute("/admin/announcements")({
  staticData: { access: "admin" },
  validateSearch: v.object({ page: searchPage }),
  component: AdminAnnouncementsScreen,
});

/**
 * お知らせの送信と、送信済みの一覧。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
function AdminAnnouncementsScreen() {
  const messages = useMessages(adminMessages).announcements;
  return (
    <div className="mx-auto max-w-190">
      <PageHeading>{messages.title}</PageHeading>
      <div className="grid gap-9">
        <AnnouncementForm />
        <Section title={messages.sent}>
          <SentAnnouncements />
        </Section>
      </div>
    </div>
  );
}

// --------------------------------------------------
// 入力と確認
// --------------------------------------------------

const LANGUAGES = ["ja", "en"] as const;

const EMPTY_CONTENT = { title: "", body: "" };

const languageInputSchema = v.object({ title: v.string(), body: v.string() });

const contentInputSchema = v.object({ ja: languageInputSchema, en: languageInputSchema });

const formSchema = v.object({
  content: v.pipe(contentInputSchema, v.transform(omitEmptyLanguage), announcementContentSchema),
});

type AnnouncementInput = v.InferOutput<typeof formSchema>;

/**
 * 何も入力していない言語を省く。
 * どちらも空なら、最初の言語の入力を求めるために残す。
 */
function omitEmptyLanguage({
  ja,
  en,
}: v.InferOutput<typeof contentInputSchema>): v.InferInput<typeof announcementContentSchema> {
  const [hasJa, hasEn] = [ja, en].map(({ title, body }) => title.trim() + body.trim() !== "");
  return { ja: hasJa || !hasEn ? ja : undefined, en: hasEn ? en : undefined };
}

function AnnouncementForm() {
  const messages = useMessages(adminMessages).announcements;
  const [sent, setSent] = useState<SentAnnouncement | null>(null);
  const form = useValidatedForm({
    schema: formSchema,
    defaultValues: { content: { ja: EMPTY_CONTENT, en: EMPTY_CONTENT } },
  });
  const confirmation = useConfirmation<AnnouncementInput, AnnouncementPreview, SentAnnouncement>({
    preview: (input) => ({ path: "/announcements/preview", body: input }),
    confirm: (input) => ({
      method: "POST",
      path: "/announcements",
      body: input,
      isIdempotent: true,
    }),
    onConfirmed: (result) => {
      setSent(result);
      form.reset();
    },
  });
  const { review } = confirmation;
  const fieldLabels = Object.fromEntries(
    LANGUAGES.flatMap((language) => [
      [`content.${language}.title`, `${messages.languages[language]} / ${messages.contentTitle}`],
      [`content.${language}.body`, `${messages.languages[language]} / ${messages.body}`],
    ]),
  );
  const submit = form.handleSubmit((input) => {
    setSent(null);
    confirmation.open(input);
  });

  return (
    <div>
      <form className="grid gap-4" hidden={review !== null} noValidate onSubmit={submit}>
        {sent && (
          <Notice isFocused status="success">
            <p>{messages.done(formatNumber(sent.recipientCount))}</p>
          </Notice>
        )}
        <p>{messages.guide}</p>
        <div className="grid gap-4 wide:grid-cols-2">
          {LANGUAGES.map((language) => (
            <fieldset
              className="bg-surface-secondary grid content-start gap-4 rounded-3xl p-4.5"
              key={language}
            >
              {/* 角の丸い枠の中に見出しを置くため、`legend`を浮かせる。 */}
              <legend className="float-left font-semibold">{messages.languages[language]}</legend>
              <FormTextField
                autoComplete="off"
                control={form.control}
                description={messages.contentTitleNote}
                label={messages.contentTitle}
                name={`content.${language}.title`}
              />
              <FormTextField
                control={form.control}
                description={messages.bodyNote}
                isMultiline
                label={messages.body}
                name={`content.${language}.body`}
              />
            </fieldset>
          ))}
        </div>
        {confirmation.error && !review && (
          <FailureNotice error={confirmation.error} fieldLabels={fieldLabels} />
        )}
        <div className="flex justify-end">
          <SubmitButton isPending={confirmation.isPreviewing}>{messages.review}</SubmitButton>
        </div>
      </form>
      {review && (
        <ConfirmPanel
          confirmation={confirmation}
          confirmLabel={messages.send}
          fieldLabels={fieldLabels}
        >
          <div className="grid gap-4">
            <SummaryList
              items={[
                {
                  term: messages.recipients,
                  detail: messages.recipientCount(formatNumber(review.preview.recipientCount)),
                },
              ]}
            />
            <AnnouncementContent content={review.input.content} />
            <Notice status="warning">{messages.warning}</Notice>
          </div>
        </ConfirmPanel>
      )}
    </div>
  );
}

// --------------------------------------------------

function SentAnnouncements() {
  const messages = useMessages(adminMessages).announcements;
  const { page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const announcements = useQuery(pageQuery<Announcement>("session", "/announcements", { page }));
  return (
    <PagedResult
      emptyMessage={messages.empty}
      onPageChange={(nextPage) => void navigate({ search: { page: nextPage }, resetScroll: false })}
      query={announcements}
    >
      {(items) => (
        <ul
          aria-label={messages.sent}
          className="bg-surface-secondary divide-separator divide-y rounded-3xl"
        >
          {items.map(({ announcementId, content, senderUserId, createdAt }) => (
            <li className="grid gap-3 px-4 py-3.5" key={announcementId}>
              <AnnouncementContent content={content} />
              <p className="text-muted text-[13px] wrap-anywhere">
                {messages.sender} <code>{senderUserId}</code> / <DateTime value={createdAt} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </PagedResult>
  );
}

/** 入力した言語ごとの、タイトルと本文。 */
function AnnouncementContent({ content }: { content: Announcement["content"] }) {
  const { languages } = useMessages(adminMessages).announcements;
  return LANGUAGES.map((language) => {
    const text = content[language];
    return (
      text && (
        <div key={language}>
          <p className="text-muted text-[13px]">{languages[language]}</p>
          <p className="font-semibold wrap-anywhere" lang={language}>
            {text.title}
          </p>
          <AnnouncementBody body={text.body} language={language} />
        </div>
      )
    );
  });
}
