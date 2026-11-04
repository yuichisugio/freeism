import { describe, expect, it } from "vite-plus/test";

import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertPublicUser, insertUser, updateProfileRow } from "../../test/support/user-rows";

/**
 * 検索の応答の本文。
 */
interface SearchBody {
  data: { id: string; editable: boolean }[];
  meta: Record<string, unknown>;
}

/**
 * 検索の条件をJSON本文のQUERYで送る。
 */
function search(browser: TestBrowser, body: unknown) {
  return browser.fetch("/api/v1/search", {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * 検索に成功したことを確かめ、結果のIDを並び順のまま返す。
 */
async function searchIds(browser: TestBrowser, body: unknown): Promise<string[]> {
  const response = await search(browser, body);
  expect(response.status).toBe(200);
  return (await response.json<SearchBody>()).data.map((item) => item.id);
}

/**
 * テストごとに重ならない、英小文字と数字の検索語を作る。
 * D1はテストファイルの中で共有するため、各テストはこの語かIDの指定で、自分が入れた利用者だけを検索する。
 */
function uniqueWord(): string {
  return `w${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/**
 * 検索語の照合・公開条件・並び順・ページ・フィルター・入力の検証を、利用者の検索で確かめる。
 * 評価軸とパッケージは、まだ検索の対象を持たない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 */
describe("検索語の照合", () => {
  it("空白で区切った語がすべて名前かIDに部分一致する利用者を、英字の大小を区別せずに返す", async () => {
    const word = uniqueWord();
    const nameMatch = await insertPublicUser({ name: `${word} ALPHA beta` });
    const idMatch = await insertPublicUser({ id: `${uniqueWord()}alpha`, name: `${word} gamma` });
    await insertPublicUser({ name: `${word} gamma` });
    await insertPublicUser({ name: "other alpha" });

    const ids = await searchIds(createTestBrowser(), { q: ` ${word.toUpperCase()}　Alpha ` });

    expect(ids).toEqual([nameMatch, idMatch]);
  });

  it("プロフィール全体か基本情報が非公開の利用者と退会済みの利用者は、本人やappAdminが検索してもIDを指定しても返さない", async () => {
    const owner = await signInAsNewUser();
    const publicUser = await insertPublicUser();
    const hiddenIds = [
      owner.userId,
      await insertUser({ isBasicInfoPublic: true }),
      await insertUser({ isProfilePublic: true }),
      await insertPublicUser({ pointsStatus: "CLOSED" }),
    ];
    const ids = [publicUser, ...hiddenIds];

    expect(await searchIds(createTestBrowser(), { ids })).toEqual([publicUser]);
    expect(await searchIds(owner.browser, { ids })).toEqual([publicUser]);
    expect(await searchIds((await signInAsAppAdmin()).browser, { ids })).toEqual([publicUser]);
  });
});

describe("並び順", () => {
  it("RELEVANCEは、ID完全一致・名前完全一致・名前前方一致・その他の順に並べ、同順位は名前・IDの順にする", async () => {
    const word = uniqueWord();
    const otherB = await insertPublicUser({ id: `b${uniqueWord()}`, name: `x${word}` });
    const prefixB = await insertPublicUser({ name: `${word}b` });
    const nameExact = await insertPublicUser({ name: word.toUpperCase() });
    const otherA = await insertPublicUser({ id: `a${uniqueWord()}`, name: `x${word}` });
    const prefixA = await insertPublicUser({ name: `${word}a` });
    const idExact = await insertPublicUser({ id: word, name: "zz" });

    const ids = await searchIds(createTestBrowser(), { q: word });

    expect(ids).toEqual([idExact, nameExact, prefixA, prefixB, otherA, otherB]);
  });

  it.each([
    ["検索語が空のRELEVANCEは、名前順", "RELEVANCE", ["zero", "first", "second", "third"]],
    ["NAMEは、名前順", "NAME", ["zero", "first", "second", "third"]],
    ["CREATED_AT_ASCは、登録日時の古い順", "CREATED_AT_ASC", ["zero", "second", "third", "first"]],
    [
      "CREATED_AT_DESCは、登録日時の新しい順",
      "CREATED_AT_DESC",
      ["first", "second", "third", "zero"],
    ],
  ])("%sに並べ、同順位はIDの順にする", async (_, sort, expectedOrder) => {
    const word = uniqueWord();
    const base = Date.UTC(2026, 0, 1);
    const users = {
      first: await insertPublicUser({ name: "a", createdAt: new Date(base + 2_000) }),
      second: await insertPublicUser({
        id: `a${word}`,
        name: "b",
        createdAt: new Date(base + 1_000),
      }),
      third: await insertPublicUser({
        id: `b${word}`,
        name: "b",
        createdAt: new Date(base + 1_000),
      }),
      zero: await insertPublicUser({ name: "0", createdAt: new Date(base) }),
    };

    const ids = await searchIds(createTestBrowser(), { ids: Object.values(users), sort });

    expect(ids).toEqual(expectedOrder.map((key) => users[key as keyof typeof users]));
  });
});

describe("ページ", () => {
  it("pageSizeの件数ずつ返し、前後のページの有無をmetaで示す", async () => {
    const word = uniqueWord();
    const userIds: string[] = [];
    for (let index = 1; index <= 6; index += 1) {
      userIds.push(await insertPublicUser({ name: `${word}${index}` }));
    }
    const browser = createTestBrowser();

    const first = await search(browser, { q: word, pageSize: 5 });
    const second = await search(browser, { q: word, pageSize: 5, page: 2 });
    const whole = await search(browser, { q: word });

    const requestId = expect.stringMatching(/^req_/);
    const firstBody = await first.json<SearchBody>();
    expect(firstBody.data.map((item) => item.id)).toEqual(userIds.slice(0, 5));
    expect(firstBody.meta).toEqual({
      requestId,
      page: 1,
      pageSize: 5,
      hasPrevious: false,
      hasNext: true,
    });
    const secondBody = await second.json<SearchBody>();
    expect(secondBody.data.map((item) => item.id)).toEqual(userIds.slice(5));
    expect(secondBody.meta).toEqual({
      requestId,
      page: 2,
      pageSize: 5,
      hasPrevious: true,
      hasNext: false,
    });
    const wholeBody = await whole.json<SearchBody>();
    expect(wholeBody.data.map((item) => item.id)).toEqual(userIds);
    expect(wholeBody.meta).toEqual({
      requestId,
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
    });
  });
});

describe("フィルターと編集権限", () => {
  it.each([
    ["利用状態の停止中のみ", { statusFilter: "INACTIVE" }],
    ["公開範囲の非公開のみ", { visibilityFilter: "PRIVATE" }],
    ["種類の評価軸とパッケージ", { types: ["EVALUATION_CRITERION", "POINT_PACKAGE"] }],
  ])("%sでは、利用者を返さずに空の配列を返す", async (_, filters) => {
    const userId = await insertPublicUser();
    const { browser } = await signInAsNewUser();

    expect(await searchIds(browser, { ids: [userId], ...filters })).toEqual([]);
  });

  it.each([
    ["利用状態の稼働のみ", { statusFilter: "ACTIVE" }],
    ["公開範囲の公開のみ", { visibilityFilter: "PUBLIC" }],
    ["種類の利用者", { types: ["USER"] }],
  ])("%sでは、公開の利用者を返す", async (_, filters) => {
    const userId = await insertPublicUser();

    expect(await searchIds(createTestBrowser(), { ids: [userId], ...filters })).toEqual([userId]);
  });

  it("ログイン中の本人だけを編集できる利用者とし、EDITABLE・NOT_EDITABLEで絞り込む", async () => {
    const owner = await signInAsNewUser();
    await updateProfileRow(owner.userId, {
      name: "a",
      isProfilePublic: true,
      isBasicInfoPublic: true,
    });
    const otherId = await insertPublicUser({ name: "b" });
    const ids = [owner.userId, otherId];

    const response = await search(owner.browser, { ids });

    const body = await response.json<SearchBody>();
    expect(body.data.map(({ id, editable }) => ({ id, editable }))).toEqual([
      { id: owner.userId, editable: true },
      { id: otherId, editable: false },
    ]);
    expect(await searchIds(owner.browser, { ids, permissionFilter: "EDITABLE" })).toEqual([
      owner.userId,
    ]);
    expect(await searchIds(owner.browser, { ids, permissionFilter: "NOT_EDITABLE" })).toEqual([
      otherId,
    ]);
  });

  it("未ログインでは、どの利用者も編集できないものとし、EDITABLEは空の配列を返す", async () => {
    const first = await insertPublicUser({ name: "a" });
    const second = await insertPublicUser({ name: "b" });
    const browser = createTestBrowser();

    const response = await search(browser, { ids: [first, second] });

    const body = await response.json<SearchBody>();
    expect(body.data.map((item) => item.editable)).toEqual([false, false]);
    expect(
      await searchIds(browser, { ids: [first, second], permissionFilter: "EDITABLE" }),
    ).toEqual([]);
    expect(
      await searchIds(browser, { ids: [first, second], permissionFilter: "NOT_EDITABLE" }),
    ).toEqual([first, second]);
  });
});

describe("応答の項目", () => {
  it("利用者の結果は、表示名・説明・登録日時を返し、評価軸だけが持つ項目はnullにする", async () => {
    const createdAt = new Date(Date.UTC(2026, 3, 1, 9, 30, 15, 123));
    const userId = await insertPublicUser({ name: "表示名", description: "説明", createdAt });

    const response = await search(createTestBrowser(), { ids: [userId] });

    expect(response.status).toBe(200);
    expect((await response.json<SearchBody>()).data).toEqual([
      {
        type: "USER",
        id: userId,
        name: "表示名",
        isPublic: true,
        status: "ACTIVE",
        editable: false,
        description: "説明",
        createdAt: "2026-04-01T09:30:15.123Z",
        minimumUnit: null,
        transferEnabled: null,
        exchangeEnabled: null,
        buyNowEnabled: null,
        autoDistributionMode: null,
      },
    ]);
  });
});

describe("入力の検証", () => {
  it("前後の空白を除いて100文字の検索語は受け付ける", async () => {
    const response = await search(createTestBrowser(), { q: `　 ${"あ".repeat(100)} ` });

    expect(response.status).toBe(200);
  });

  it.each([
    ["101文字の検索語", { q: "あ".repeat(101) }],
    ["空の種類", { types: [] }],
    ["重複した種類", { types: ["USER", "USER"] }],
    ["未定義の種類", { types: ["ADMIN"] }],
    ["空のID集合", { ids: [] }],
    ["101件のID集合", { ids: Array.from({ length: 101 }, (_, index) => `id-${index}`) }],
    ["重複したID集合", { ids: ["id-1", "id-1"] }],
    ["未定義の利用状態", { statusFilter: "CLOSED" }],
    ["未定義の並び順", { sort: "OLDEST" }],
    ["0のページ番号", { page: 0 }],
    ["整数でないページ番号", { page: 1.5 }],
    ["5・20以外の件数", { pageSize: 10 }],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const response = await search(createTestBrowser(), body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
