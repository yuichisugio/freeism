import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";

import type { ReceivedReview, UserProfile } from "../../../shared/contracts/users.ts";
import { apiPath } from "../../api/api-client.ts";
import { useViewer } from "../../auth/viewer.tsx";
import { ButtonLink, TextLink } from "../../components/app-link.tsx";
import { DateTime } from "../../components/date-time.tsx";
import { IdentityMark } from "../../components/identity-mark.tsx";
import { PagedResult } from "../../components/paged-result.tsx";
import { Section } from "../../components/panel.tsx";
import { ExternalAccounts } from "../../components/profile/external-accounts.tsx";
import { QueryResult } from "../../components/query-result.tsx";
import { StarRating } from "../../components/reviews/star-rating.tsx";
import { useDisplayName, UserLink } from "../../components/user-name.tsx";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { profileMessages } from "../../i18n/messages/profile-messages.ts";
import { reviewMessages } from "../../i18n/messages/review-messages.ts";
import { dataQuery, pageQuery } from "../../query/api-query.ts";
import { searchPage } from "../../search-params.ts";

export const Route = createFileRoute("/users/$userId")({
  validateSearch: v.object({ page: searchPage }),
  component: UserScreen,
});

/**
 * 公開プロフィール。未ログインでも閲覧できる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#プロフィール
 */
function UserScreen() {
  const { userId } = Route.useParams();
  const messages = useMessages(profileMessages);
  const profile = useQuery(dataQuery<UserProfile>("public", apiPath`/users/${userId}`));

  return (
    <div className="mx-auto max-w-190">
      <QueryResult query={profile}>
        {(data) => (
          <>
            <ProfileHeading profile={data} />
            <div className="grid grid-cols-1 gap-7">
              <Reputation profile={data} />
              <Section title={messages.accounts}>
                <ExternalAccounts {...data} />
              </Section>
              <Section title={messages.receivedReviews}>
                <ReceivedReviews userId={userId} />
              </Section>
            </div>
          </>
        )}
      </QueryResult>
    </div>
  );
}

// --------------------------------------------------

function ProfileHeading({ profile: { userId, name } }: { profile: UserProfile }) {
  const { edit } = useMessages(profileMessages);
  const displayName = useDisplayName()(name);
  const viewer = useViewer();
  const isOwn = viewer.status === "user" && viewer.user.userId === userId;
  return (
    <div className="mb-5.5 flex flex-wrap items-start gap-3.5">
      <IdentityMark id={userId} name={displayName} size="lg" />
      <div className="min-w-0 flex-1 basis-60 wrap-anywhere">
        <h1>{displayName}</h1>
        <code className="text-muted">{userId}</code>
      </div>
      {isOwn && (
        <ButtonLink href="/settings" variant="outline">
          {edit}
        </ButtonLink>
      )}
    </div>
  );
}

/** 星の平均とブラックカウント。 */
function Reputation({
  profile: { averageRating, reviewCount, blackCount },
}: {
  profile: UserProfile;
}) {
  const messages = useMessages(profileMessages);
  return (
    <dl className="bg-surface-secondary grid grid-cols-2 gap-4 rounded-3xl p-4.5">
      <div>
        <dt className="text-muted">{messages.rating}</dt>
        <dd>
          {averageRating === null ? (
            messages.noRating
          ) : (
            <span className="flex flex-wrap items-center gap-x-2">
              <strong className="text-[22px] tabular-nums">{averageRating.toFixed(1)}</strong>
              <StarRating rating={Math.round(averageRating)} />
              <span className="text-muted text-[13px]">
                {messages.reviewCount(formatNumber(reviewCount))}
              </span>
            </span>
          )}
        </dd>
      </div>
      <div>
        <dt className="text-muted">{messages.blackCount}</dt>
        <dd>
          <strong className="text-[22px] tabular-nums">
            {messages.blackCountTimes(formatNumber(blackCount))}
          </strong>
          <p className="text-muted text-[13px]">{messages.blackCountDescription}</p>
        </dd>
      </div>
    </dl>
  );
}

function ReceivedReviews({ userId }: { userId: string }) {
  const { notReceived } = useMessages(reviewMessages);
  const navigate = Route.useNavigate();
  const { page } = Route.useSearch();
  const reviews = useQuery(
    pageQuery<ReceivedReview>("public", apiPath`/users/${userId}/reviews`, { page }),
  );
  return (
    <PagedResult
      emptyMessage={notReceived}
      onPageChange={(nextPage) => void navigate({ search: { page: nextPage }, resetScroll: false })}
      query={reviews}
    >
      {(items) => (
        <ul className="bg-surface-secondary divide-separator divide-y rounded-3xl">
          {items.map(({ reviewer, auctionId, auctionTitle, rating, comment, updatedAt }) => (
            <li
              className="grid gap-1 px-4 py-3 wrap-anywhere"
              key={`${auctionId} ${reviewer.userId} ${updatedAt}`}
            >
              <div className="flex flex-wrap items-center gap-x-2.5">
                <UserLink {...reviewer} />
                <StarRating rating={rating} />
              </div>
              {comment && <p className="whitespace-pre-line">{comment}</p>}
              <p className="text-muted text-[13px]">
                <TextLink href={apiPath`/auctions/${auctionId}`}>{auctionTitle}</TextLink>{" "}
                <DateTime value={updatedAt} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </PagedResult>
  );
}
