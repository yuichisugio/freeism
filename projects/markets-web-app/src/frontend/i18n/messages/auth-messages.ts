import type { AuthFailureKind } from "../../auth/auth-failure.ts";

/** ログイン・アカウントの切替と、認証の失敗の文言。 */
const ja = {
  login: "ログイン",
  loginRequired: "この画面を使うには、ログインしてください。",
  permissionRequired: "この画面を使う権限がありません。",
  sessionFailed: "ログインの状態を確かめられませんでした。",
  modal: {
    login: "ログイン",
    addAccount: "アカウントを追加",
    continueWith: (provider: string) => `${provider}で続ける`,
    discardNotice: "ログインすると、保存していない入力は破棄されます。",
    limit: (count: number) =>
      `同時にログインできるのは${count}アカウントまでです。追加するには、どれかをログアウトしてください。`,
    consent: {
      before: "初回登録では、このボタンから登録すると、",
      terms: "利用規約",
      between: "に同意したことになります。",
      privacy: "プライバシーポリシー",
      after: "も確認してください。",
    },
  },
  accounts: {
    menu: (name: string) => `アカウントのメニュー：${name}`,
    list: "アカウント",
    add: "アカウントを追加",
    openList: "アカウントの一覧",
    logOut: "このアカウントをログアウト",
    logOutAll: "このブラウザの全アカウントをログアウト",
    adminUsers: "管理者とログインの停止",
    adminAnnouncements: "お知らせの送信",
    failedTitle: "操作を完了できませんでした",
    expired: (name: string) =>
      `「${name}」のログインは期限が切れているため、一覧から外しました。もう一度ログインしてください。`,
  },
  select: {
    title: "アカウントを選ぶ",
    current: "選択中",
    choose: "選ぶ",
    chooseAccount: (name: string) => `${name}を選ぶ`,
    logOut: "ログアウト",
    logOutAccount: (name: string) => `${name}をログアウト`,
    empty: "ログイン中のアカウントはありません。",
  },
  error: {
    title: "ログインできませんでした",
    code: "エラーコード：",
    retry: "もう一度ログインする",
    contact: "問い合わせ方法を見る",
    home: "ホームへ戻る",
  },
  failures: {
    denied: "認証元で許可されませんでした。続けるには、もう一度やり直してください。",
    interrupted: "手続きが途中で切れました。最初からやり直してください。",
    connection: "認証元との通信に失敗しました。しばらく待ってから、もう一度やり直してください。",
    linkedToOther: "このアカウントは、別のMarketsのアカウントに連携されています。",
    banned: "このアカウントは、ログインが停止されています。運営者に問い合わせてください。",
    failed: "認証に失敗しました。もう一度やり直してください。",
  } satisfies Record<AuthFailureKind, string>,
};

const en = {
  login: "Log in",
  loginRequired: "Log in to use this page.",
  permissionRequired: "You do not have permission to use this page.",
  sessionFailed: "Could not check whether you are logged in.",
  modal: {
    login: "Log in",
    addAccount: "Add account",
    continueWith: (provider: string) => `Continue with ${provider}`,
    discardNotice: "Your unsaved input will be discarded when you log in.",
    limit: (count: number) =>
      `You can stay logged in to up to ${count} accounts. Log out of one to add another.`,
    consent: {
      before: "If you are new, registering with these buttons means you agree to the ",
      terms: "Terms of Service",
      between: ". Please also read the ",
      privacy: "Privacy Policy",
      after: ".",
    },
  },
  accounts: {
    menu: (name: string) => `Account menu: ${name}`,
    list: "Accounts",
    add: "Add account",
    openList: "All accounts",
    logOut: "Log out of this account",
    logOutAll: "Log out of all accounts in this browser",
    adminUsers: "Administrators and suspensions",
    adminAnnouncements: "Send announcements",
    failedTitle: "Could not complete the operation",
    expired: (name: string) =>
      `The login of “${name}” has expired, so it was removed from the list. Log in again.`,
  },
  select: {
    title: "Choose an account",
    current: "Selected",
    choose: "Choose",
    chooseAccount: (name: string) => `Choose ${name}`,
    logOut: "Log out",
    logOutAccount: (name: string) => `Log out of ${name}`,
    empty: "You are not logged in to any account.",
  },
  error: {
    title: "Could not log in",
    code: "Error code: ",
    retry: "Log in again",
    contact: "How to contact us",
    home: "Back to home",
  },
  failures: {
    denied: "Access was not granted by the provider. Try again to continue.",
    interrupted: "The process was interrupted. Start again from the beginning.",
    connection: "Could not communicate with the provider. Wait a while and try again.",
    linkedToOther: "This account is linked to a different Markets account.",
    banned: "This account is suspended. Contact the operator.",
    failed: "Authentication failed. Try again.",
  } satisfies Record<AuthFailureKind, string>,
} satisfies typeof ja;

export const authMessages = { ja, en };
