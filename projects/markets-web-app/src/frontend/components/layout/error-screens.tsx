import { Button } from "@heroui/react";

import { useMessages } from "../../i18n/language.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { ButtonLink } from "../app-link.tsx";
import { CenteredPage } from "../panel.tsx";

/** 存在しないURLの画面。 */
export function NotFoundScreen() {
  const messages = useMessages(layoutMessages);
  return (
    <CenteredPage description={messages.notFound.description} title={messages.notFound.title}>
      <ButtonLink className="justify-self-center" href="/" variant="outline">
        {messages.backToHome}
      </ButtonLink>
    </CenteredPage>
  );
}

/** 画面の描画に失敗したときの画面。 */
export function UnexpectedErrorScreen() {
  const messages = useMessages(layoutMessages);
  return (
    <CenteredPage
      description={messages.unexpectedError.description}
      title={messages.unexpectedError.title}
    >
      <Button className="justify-self-center" onPress={() => location.reload()} variant="outline">
        {messages.reload}
      </Button>
    </CenteredPage>
  );
}
