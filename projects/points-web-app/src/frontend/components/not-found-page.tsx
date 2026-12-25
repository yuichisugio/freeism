import { buttonVariants } from "@heroui/react";
import { Link } from "@tanstack/react-router";

import { useMessages } from "../i18n/messages";
import { PageLayout } from "./page-layout";

/**
 * 存在しないURLと、見られない対象の画面。
 * 一致しないURLの経路`/$`と、経路の`notFoundComponent`と、取得が`404 RESOURCE_NOT_FOUND`の画面で使う。
 * @see ../routes/__root.test.tsx
 */
export function NotFoundPage() {
  const messages = useMessages();
  return (
    <PageLayout title={messages.notFound.title} width="reading">
      <div className="flex flex-col items-start gap-4">
        <p>{messages.notFound.description}</p>
        <Link to="/" className={buttonVariants({ variant: "outline" })}>
          {messages.notFound.backToHome}
        </Link>
      </div>
    </PageLayout>
  );
}
