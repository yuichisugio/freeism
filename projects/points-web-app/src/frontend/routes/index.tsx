import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { authClient, notifySessionChange } from "../auth/auth-client";

export const Route = createFileRoute("/")({
  component: IndexPage,
});

/**
 * ログインに使う認証元。
 */
const LOGIN_PROVIDERS = [
  { id: "google", label: "Google" },
  { id: "github", label: "GitHub" },
] as const;

/**
 * 同じブラウザで保持できるPointsアカウントの数。
 * サーバーのmultiSessionの`maximumSessions`と同じ値にする。
 */
const MAXIMUM_SESSIONS = 10;

type LoginProviderId = (typeof LOGIN_PROVIDERS)[number]["id"];

interface DeviceSession {
  session: { token: string };
  user: { id: string; name: string };
}

/**
 * 画面全体を読み込み直して、ホームを表示する。
 * 未保存の入力の破棄は切替・ログアウトの前に確かめるため、`useBlocker`の確認を省く。
 */
function reloadHome(router: ReturnType<typeof useRouter>) {
  return router.navigate({ to: "/", reloadDocument: true, replace: true, ignoreBlocker: true });
}

/**
 * トップ画面。
 * 本人の表示、ログイン、アカウントの追加・切替、ログアウト、ログイン手段の連携だけを置く。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 */
function IndexPage() {
  const router = useRouter();
  const session = authClient.useSession();
  const [deviceSessions, setDeviceSessions] = useState<DeviceSession[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const displayedUserId = useRef<string | null | undefined>(undefined);
  const currentUserId = session.isPending ? undefined : (session.data?.user.id ?? null);

  // ほかのタブの切替・ログアウトで本人が変わったら、画面全体を読み込み直す。
  useEffect(() => {
    if (currentUserId === undefined) return;
    if (displayedUserId.current === undefined) {
      displayedUserId.current = currentUserId;
      return;
    }
    if (displayedUserId.current !== currentUserId) void reloadHome(router);
  }, [currentUserId, router]);

  useEffect(() => {
    if (!currentUserId) return;
    void authClient.multiSession.listDeviceSessions().then(({ data }) => {
      setDeviceSessions(
        (data ?? []).toSorted(
          (a, b) => a.user.name.localeCompare(b.user.name) || a.user.id.localeCompare(b.user.id),
        ),
      );
    });
  }, [currentUserId]);

  /**
   * 認証元の画面へ移動して、ログインまたはアカウントの追加を始める。
   */
  const signIn = async (provider: LoginProviderId) => {
    const { error } = await authClient.signIn.social({ provider, callbackURL: "/" });
    if (error) setErrorMessage("ログインを開始できませんでした。");
  };

  /**
   * 認証元の画面へ移動して、現在の本人へのログイン手段の連携を始める。
   */
  const linkLoginAccount = async (provider: LoginProviderId) => {
    const { error } = await authClient.linkSocial({ provider, callbackURL: "/" });
    if (error) setErrorMessage("ログイン手段の連携を開始できませんでした。");
  };

  /**
   * 選んだアカウントへ切り替え、ほかのタブへ知らせてから画面全体を読み込み直す。
   */
  const switchAccount = async (sessionToken: string) => {
    const { error } = await authClient.multiSession.setActive({ sessionToken });
    if (error) {
      setErrorMessage("このアカウントのログインは期限切れです。もう一度ログインしてください。");
      return;
    }
    notifySessionChange();
    await reloadHome(router);
  };

  /**
   * 選んだアカウントだけをログアウトし、ほかのタブへ知らせてから画面全体を読み込み直す。
   */
  const signOutAccount = async (sessionToken: string) => {
    await authClient.multiSession.revoke({ sessionToken });
    notifySessionChange();
    await reloadHome(router);
  };

  /**
   * このブラウザの全アカウントをログアウトし、画面全体を読み込み直す。
   * ほかのタブへの知らせは、標準の`signOut`が送る。
   */
  const signOutAll = async () => {
    await authClient.signOut();
    await reloadHome(router);
  };

  if (session.isPending) return <p>読み込み中</p>;

  if (!session.data) {
    return (
      <main>
        <h1>Points</h1>
        {LOGIN_PROVIDERS.map((provider) => (
          <button key={provider.id} type="button" onClick={() => signIn(provider.id)}>
            {provider.label}でログイン
          </button>
        ))}
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </main>
    );
  }

  const { user } = session.data;
  return (
    <main>
      <h1>Points</h1>
      <p>
        {user.name}（{user.id}）
      </p>
      {errorMessage && <p role="alert">{errorMessage}</p>}

      <section>
        <h2>アカウント</h2>
        <ul>
          {deviceSessions.map((deviceSession) => (
            <li key={deviceSession.session.token}>
              {deviceSession.user.name}（{deviceSession.user.id}）
              {deviceSession.user.id === user.id ? (
                "選択中"
              ) : (
                <button type="button" onClick={() => switchAccount(deviceSession.session.token)}>
                  切り替える
                </button>
              )}
              <button type="button" onClick={() => signOutAccount(deviceSession.session.token)}>
                このアカウントをログアウト
              </button>
            </li>
          ))}
        </ul>
        {deviceSessions.length >= MAXIMUM_SESSIONS ? (
          <p>アカウントを追加するには、いずれかのアカウントをログアウトしてください。</p>
        ) : (
          LOGIN_PROVIDERS.map((provider) => (
            <button key={provider.id} type="button" onClick={() => signIn(provider.id)}>
              {provider.label}でアカウントを追加
            </button>
          ))
        )}
        <button type="button" onClick={signOutAll}>
          このブラウザの全アカウントをログアウト
        </button>
      </section>

      <section>
        <h2>ログイン手段</h2>
        {LOGIN_PROVIDERS.map((provider) => (
          <button key={provider.id} type="button" onClick={() => linkLoginAccount(provider.id)}>
            {provider.label}を連携
          </button>
        ))}
      </section>
    </main>
  );
}
