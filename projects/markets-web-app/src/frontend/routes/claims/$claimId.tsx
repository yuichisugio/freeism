import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";

import type { Claim } from "../../../shared/contracts/claims.ts";
import { apiPath } from "../../api/api-client.ts";
import { BackLink } from "../../components/back-link.tsx";
import { ClaimFacts } from "../../components/claims/claim-facts.tsx";
import { Notice } from "../../components/notice.tsx";
import { PageHeading } from "../../components/panel.tsx";
import { QueryResult } from "../../components/query-result.tsx";
import { useMessages } from "../../i18n/language.ts";
import { claimMessages } from "../../i18n/messages/claim-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { dataQuery } from "../../query/api-query.ts";

export const Route = createFileRoute("/claims/$claimId")({
  staticData: { access: "user", navigationPath: "/claims/verify" },
  component: ClaimScreen,
});

/**
 * 検証した、有効な落札証明の内容。
 * 自分の出品の落札と取り違えないように、出品者でなければ目立つように警告する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
function ClaimScreen() {
  const { claimId } = Route.useParams();
  const messages = useMessages(claimMessages);
  const { claimVerification } = useMessages(layoutMessages);
  const claim = useQuery(dataQuery<Claim>("session", apiPath`/claims/${claimId}`));

  return (
    <div className="mx-auto max-w-155">
      <BackLink href="/claims/verify">{claimVerification}</BackLink>
      <PageHeading>{messages.title}</PageHeading>
      <QueryResult query={claim}>
        {(data) => (
          <div className="grid gap-4">
            <Notice isFocused status="success">
              <p>{messages.valid}</p>
              {data.isSeller && <p className="font-semibold">{messages.isSeller}</p>}
            </Notice>
            {!data.isSeller && (
              <p
                className="border-danger text-danger flex items-center gap-2.5 rounded-2xl border-2 px-4 py-3.5 text-[17px] font-bold"
                role="alert"
              >
                <TriangleAlert aria-hidden="true" className="shrink-0" />
                {messages.isNotSeller}
              </p>
            )}
            <ClaimFacts claim={data} />
          </div>
        )}
      </QueryResult>
    </div>
  );
}
