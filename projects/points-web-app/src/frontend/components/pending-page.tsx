import type { ReactNode } from "react";

import { useMessages } from "../i18n/messages";
import { PageLayout } from "./page-layout";

/**
 * 中身を後から作る画面の仮の本文。
 * ヘッダーやホームからの導線の移動先を先に置くために使う。
 */
export function PendingPage({
  title,
  children,
}: Readonly<{ title: string; children?: ReactNode }>) {
  const messages = useMessages();
  return (
    <PageLayout title={title}>
      {children}
      <p className="mt-2">{messages.pendingPage.description}</p>
    </PageLayout>
  );
}
