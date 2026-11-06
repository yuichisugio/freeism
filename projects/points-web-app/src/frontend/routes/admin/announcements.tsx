import { createFileRoute } from "@tanstack/react-router";

import { isAppAdmin } from "../../auth/session-user";
import { AnnouncementsPanel } from "../../components/announcements";
import { PageLayout } from "../../components/page-layout";
import { PermissionDenied } from "../../components/permission-denied";
import { SignInGate } from "../../components/sign-in-gate";
import { useMessages } from "../../i18n/messages";
import { searchPageOf } from "../../search-params";

export const Route = createFileRoute("/admin/announcements")({
  validateSearch: (search): { page?: number } => ({ page: searchPageOf(search.page) }),
  component: AdminAnnouncementsPage,
});

/**
 * 全体管理者の、アプリ全体のお知らせの画面。
 * 全体管理者と利用中の全ユーザーへのお知らせを送り、送信済みの一覧を表示する。
 * 全体管理者でなければ、APIを呼ばずに権限がないことを示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ./announcements.test.tsx
 */
function AdminAnnouncementsPage() {
  const messages = useMessages();
  const { page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SignInGate title={messages.pageTitles.adminAnnouncements}>
      {(user) => (
        <PageLayout title={messages.pageTitles.adminAnnouncements}>
          <div className="mt-4 flex flex-col gap-4">
            {isAppAdmin(user) ? (
              <>
                <p>{messages.adminAnnouncements.description}</p>
                <AnnouncementsPanel
                  userId={user.id}
                  target={{ targetType: "APP" }}
                  page={page}
                  onPageChange={(next) =>
                    void navigate({
                      search: { page: next === 1 ? undefined : next },
                      resetScroll: false,
                    })
                  }
                />
              </>
            ) : (
              <PermissionDenied />
            )}
          </div>
        </PageLayout>
      )}
    </SignInGate>
  );
}
