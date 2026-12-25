import { Button, Chip } from "@heroui/react";
import { createFileRoute } from "@tanstack/react-router";
import { FileUp } from "lucide-react";
import { useState } from "react";
import { FileTrigger } from "react-aria-components/FileTrigger";
import * as v from "valibot";

import {
  type AuctionImportPreview,
  previewAuctionImportRequestSchema,
} from "../../../shared/contracts/auction-imports.ts";
import type { AuctionVersion } from "../../../shared/contracts/auction-inputs.ts";
import { ConfirmPanel } from "../../components/confirm-panel.tsx";
import { ImportColumns } from "../../components/listing/import-columns.tsx";
import { ImportFailure } from "../../components/listing/import-failure.tsx";
import { ListingHeading } from "../../components/listing/listing-heading.tsx";
import {
  AuctionReview,
  StartWarning,
  usePointsSummary,
} from "../../components/listing/listing-review.tsx";
import { Notice } from "../../components/notice.tsx";
import { useUnsavedGuard } from "../../components/unsaved-changes.tsx";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { useConfirmation } from "../../query/use-confirmation.ts";

export const Route = createFileRoute("/auctions/import")({
  staticData: { access: "user", navigationPath: "/auctions/new" },
  component: ImportAuctionsScreen,
});

/**
 * CSV出品。選んだファイルをサーバーで検証し、全行を確認してから、まとめて出品する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
function ImportAuctionsScreen() {
  const messages = useMessages(listingMessages).csv;
  const navigate = Route.useNavigate();
  const [file, setFile] = useState<File | null>(null);
  // 確定しようとした後の失敗では、出品を止めたことも知らせる。
  const [hasConfirmed, setHasConfirmed] = useState(false);
  const confirmation = useConfirmation<File, AuctionImportPreview, AuctionVersion[]>({
    preview: (input) => ({ path: "/auctions/import/preview", body: toFormData({ file: input }) }),
    confirm: (input, { validationHash }) => ({
      method: "POST",
      path: "/auctions/import",
      body: toFormData({ file: input, validationHash }),
      isIdempotent: true,
    }),
    onConfirmed: (created) =>
      void navigate({
        to: "/me/histories/created",
        state: { createdAuctionCount: created.length },
        ignoreBlocker: true,
      }),
  });
  const { review, error, isPreviewing } = confirmation;
  const isTooLarge = file !== null && !isAcceptable(file);
  useUnsavedGuard(file !== null);

  const chooseFile = (chosen: File | undefined) => {
    if (!chosen) return;
    setFile(chosen);
    setHasConfirmed(false);
    if (isAcceptable(chosen)) confirmation.open(chosen);
  };

  return (
    <div className="mx-auto max-w-190">
      <ListingHeading />
      <div className="grid grid-cols-1 gap-5" hidden={review !== null}>
        <div className="grid grid-cols-1 justify-items-start gap-2">
          <FileTrigger
            acceptedFileTypes={[".csv", "text/csv"]}
            onSelect={(files) => chooseFile(files?.[0])}
          >
            <Button isPending={isPreviewing}>
              <FileUp aria-hidden="true" />
              {messages.choose}
            </Button>
          </FileTrigger>
          <p className="text-muted text-[13px]">{messages.limit}</p>
          {file && <bdi className="wrap-anywhere">{file.name}</bdi>}
        </div>
        {isTooLarge ? (
          <Notice status="danger">{messages.fileTooLarge}</Notice>
        ) : (
          !review && error && <ImportFailure error={error} isStopped={hasConfirmed} />
        )}
        <ImportColumns />
      </div>
      {review && (
        <ConfirmPanel
          confirmLabel={messages.createAll}
          confirmation={{
            ...confirmation,
            confirm: () => {
              setHasConfirmed(true);
              confirmation.confirm();
            },
            close: () => {
              setFile(null);
              confirmation.close();
            },
          }}
          title={messages.reviewTitle(formatNumber(review.preview.rows.length))}
        >
          <div className="grid grid-cols-1 gap-4">
            {review.preview.rows.map((row) => (
              <ImportedRow key={row.row} row={row} />
            ))}
            <StartWarning />
          </div>
        </ConfirmPanel>
      )}
    </div>
  );
}

/** 確認で示す、CSVの1行。 */
function ImportedRow({ row }: { row: AuctionImportPreview["rows"][number] }) {
  const { csv } = useMessages(listingMessages);
  const summarizePoints = usePointsSummary();
  return (
    <details className="border-border rounded-3xl border" open>
      <summary className="cursor-pointer px-4 py-3">
        <Chip>{csv.row(row.row)}</Chip>{" "}
        <bdi className="font-semibold wrap-anywhere">{row.title}</bdi>
      </summary>
      <div className="px-4 pb-4">
        <AuctionReview
          auction={row}
          points={[
            ...summarizePoints(row),
            {
              term: csv.connection,
              detail: (
                <>
                  {row.providerDisplayName} <code>{row.pointsConnectionId}</code>
                </>
              ),
            },
          ]}
        />
      </div>
    </details>
  );
}

// --------------------------------------------------

/** 容量の上限に収まるファイルか。 */
function isAcceptable(file: File): boolean {
  return v.is(previewAuctionImportRequestSchema, { file });
}

function toFormData(fields: Record<string, string | File>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}
