/**
 * 見本データの利用者と、偽のGoogle・GitHub・Points・Accountsの本人・評価軸・残高。
 * D1へ入れる行と、偽のサーバーの応答で、同じIDを使う。
 */

/** 長い文字列の折り返しを確かめるための、上限の100文字に近い名前。 */
const LONG_NAME = `とても長い表示名を使っている利用者👩‍🎨✨${"ながい名前".repeat(14)}`;

export interface SampleUser {
  userId: string;
  name: string;
  /** 偽の認証元の画面に出す、利用者の状態。 */
  note: string;
  /** GitHubでもログインできる場合の、GitHubのアカウントID。 */
  gitHubId?: number;
  role?: "appAdmin";
  isBanned?: boolean;
  isClosed?: boolean;
  externalAccounts?: { service: string; accountName: string }[];
}

/** 名前を付けて使う利用者。GoogleのアカウントIDは`google-{userId}`とする。 */
export const SAMPLE_USERS = [
  {
    userId: "user-seller",
    name: "佐藤工房",
    note: "出品者。Points・Accounts連携あり",
    gitHubId: 1001,
    externalAccounts: [
      { service: "X", accountName: "sato_koubou" },
      { service: "メルカリ", accountName: "佐藤工房🪵" },
    ],
  },
  { userId: "user-bidder", name: "山田太郎", note: "入札・落札の多い利用者", gitHubId: 1002 },
  { userId: "user-rival", name: "Alexandra Montgomery", note: "競合の入札者（英語名）" },
  { userId: "user-long", name: LONG_NAME, note: "長い名前と絵文字。落選が多い" },
  { userId: "user-poor", name: "残高ゼロの鈴木", note: "残高不足で除外された入札者" },
  { userId: "user-reauth", name: "高橋みなみ", note: "Pointsの再認可が必要" },
  { userId: "user-unlinked", name: "新人の田中", note: "Points・Accounts連携なし" },
  { userId: "user-admin", name: "運営の伊藤", note: "管理者", role: "appAdmin" },
  { userId: "user-leaving", name: "退会を試す人", note: "退会の確認用。取引なし" },
  { userId: "user-banned", name: "停止中の渡辺", note: "ログイン停止中", isBanned: true },
  { userId: "user-closed", name: "仮ユーザー", note: "退会済み。再開できる", isClosed: true },
] as const satisfies readonly SampleUser[];

export type SampleUserId = (typeof SAMPLE_USERS)[number]["userId"];

/** 入札の多い出品と、利用者の一覧のページ送りに使う利用者。 */
export const CROWD_USERS: SampleUser[] = Array.from({ length: 40 }, (_, index) => ({
  userId: `crowd-${String(index + 1).padStart(2, "0")}`,
  name: index % 3 === 0 ? `Bidder No.${index + 1}` : `入札者${index + 1}号`,
  note: "入札の多い出品の参加者",
}));

// --------------------------------------------------

export interface Criterion {
  id: string;
  name: string;
  isPublic: boolean;
  status: "ACTIVE" | "INACTIVE";
  minimumUnit: string;
  buyNowEnabled: boolean;
}

export const CRITERIA = {
  contribution: {
    id: "criterion-contribution",
    name: "貢献",
    isPublic: true,
    status: "ACTIVE",
    minimumUnit: "1",
    buyNowEnabled: true,
  },
  learning: {
    id: "criterion-learning",
    name: "学習",
    isPublic: true,
    status: "ACTIVE",
    minimumUnit: "0.5",
    buyNowEnabled: true,
  },
  private: {
    id: "criterion-private",
    name: "社内評価",
    isPublic: false,
    status: "ACTIVE",
    minimumUnit: "0.0001",
    buyNowEnabled: true,
  },
  noBuyNow: {
    id: "criterion-no-buy-now",
    name: "地域活動（即決不可）",
    isPublic: true,
    status: "ACTIVE",
    minimumUnit: "1",
    buyNowEnabled: false,
  },
  long: {
    id: "criterion-long",
    name: "Open Source Contribution & Community Leadership 🌏 とても長い評価軸の名前の表示確認用",
    isPublic: true,
    status: "ACTIVE",
    minimumUnit: "0.01",
    buyNowEnabled: true,
  },
  inactive: {
    id: "criterion-inactive",
    name: "停止中の評価軸",
    isPublic: true,
    status: "INACTIVE",
    minimumUnit: "1",
    buyNowEnabled: true,
  },
} as const satisfies Record<string, Criterion>;

export interface PointPackage {
  id: string;
  name: string;
  isPublic: boolean;
  status: "ACTIVE" | "INACTIVE";
  components: { criterion: Criterion; weight: number }[];
}

export const POINT_PACKAGES: PointPackage[] = [
  {
    id: "package-basic",
    name: "基本パッケージ",
    isPublic: true,
    status: "ACTIVE",
    components: [
      { criterion: CRITERIA.contribution, weight: 3 },
      { criterion: CRITERIA.learning, weight: 2 },
    ],
  },
  {
    id: "package-private",
    name: "社内向けパッケージ",
    isPublic: false,
    status: "ACTIVE",
    components: [
      { criterion: CRITERIA.contribution, weight: 1 },
      { criterion: CRITERIA.private, weight: 1 },
    ],
  },
  {
    id: "package-no-buy-now",
    name: "即決できないパッケージ",
    isPublic: true,
    status: "ACTIVE",
    components: [
      { criterion: CRITERIA.contribution, weight: 1 },
      { criterion: CRITERIA.noBuyNow, weight: 1 },
    ],
  },
];

// --------------------------------------------------

/** Pointsの本人と、評価軸ごとの初めの残高。 */
export interface PointsAccount {
  sub: string;
  name: string;
  balances: { criterion: Criterion; balance: string }[];
}

/** 全部の評価軸に、同じ残高を持つPointsの本人を作る。 */
function createPointsAccount(sub: string, name: string, balance: string): PointsAccount {
  return {
    sub,
    name,
    balances: Object.values(CRITERIA).map((criterion) => ({ criterion, balance })),
  };
}

/** 利用者と連携済みのPointsの本人の`sub`。 */
export function getPointsSubject(userId: string): string {
  return `points-${userId}`;
}

/** `user-seller`が連携した、2つ目のPointsの名義。 */
export const SECOND_POINTS_SUBJECT = "points-user-seller-second";

export const POINTS_ACCOUNTS: PointsAccount[] = [
  createPointsAccount(getPointsSubject("user-seller"), "佐藤工房（Points）", "5000"),
  createPointsAccount(SECOND_POINTS_SUBJECT, "佐藤工房の副名義", "12.5"),
  createPointsAccount(getPointsSubject("user-bidder"), "山田太郎（Points）", "100000"),
  createPointsAccount(getPointsSubject("user-rival"), "Alexandra (Points)", "50000.25"),
  createPointsAccount(getPointsSubject("user-long"), "長い名前の人（Points）", "3000"),
  createPointsAccount(getPointsSubject("user-poor"), "残高ゼロの鈴木（Points）", "0"),
  createPointsAccount(getPointsSubject("user-reauth"), "高橋みなみ（Points）", "800"),
  createPointsAccount(getPointsSubject("user-leaving"), "退会を試す人（Points）", "100"),
  createPointsAccount("points-spare-rich", "未連携・残高が多い", "123456789012345678901234.5678"),
  createPointsAccount("points-spare-negative", "未連携・残高がマイナス", "-20"),
  { sub: "points-spare-empty", name: "未連携・残高なし", balances: [] },
  ...CROWD_USERS.map(({ userId, name }) =>
    createPointsAccount(getPointsSubject(userId), name, "10000"),
  ),
];

// --------------------------------------------------

/** Accountsの本人と、`external-accounts`のAPIが返す外部アカウント。 */
export const ACCOUNTS_USERS = [
  {
    sub: "accounts-user-seller",
    name: "佐藤工房（Accounts）",
    externalAccounts: [
      createExternalAccount("github", "sato-koubou", "https://github.com/sato-koubou"),
      createExternalAccount(null, null, "https://sato-koubou.example.com/"),
    ],
  },
  {
    sub: "accounts-spare",
    name: "未連携・外部アカウント3件",
    externalAccounts: [
      createExternalAccount("github", "spare-user", "https://github.com/spare-user"),
      createExternalAccount("x", "spare_user_with_a_long_name", "https://x.com/spare_user"),
      createExternalAccount(null, null, "https://blog.example.com/とても長いURL/profile"),
    ],
  },
  { sub: "accounts-spare-empty", name: "未連携・外部アカウントなし", externalAccounts: [] },
];

function createExternalAccount(service: string | null, username: string | null, url: string) {
  return {
    service,
    identifiers: [
      ...(service && username
        ? [{ type: "provider_username" as const, provider: service, username }]
        : []),
      { type: "url" as const, url },
    ],
    verifications: [
      {
        method: service ? ("oauth" as const) : ("dns_txt" as const),
        verifiedAt: "2026-11-03T01:23:45.000Z",
      },
    ],
  };
}
