import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { readReturnPath } from "../../auth/return-path.ts";
import { setLanguage } from "../../i18n/language.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

describe("出品フォーム", () => {
  it("複数の出品を確認してから、まとめて作成する", async () => {
    mockListing();
    const creations = mockApi("POST", "/auctions", () => dataResponse([], 201));
    const { user, router } = await renderApp("/auctions/new");

    await user.type(await screen.findByLabelText("商品名"), "木の椅子");
    await user.type(screen.getByLabelText("説明（任意）"), "郵送します。");
    await user.type(
      screen.getByLabelText("参考URL（任意）"),
      "https://example.com/a\nhttps://example.com/b",
    );
    await addItems(user, screen, ["基本パッケージ", "非公開の軸"]);
    const weights = screen.getAllByLabelText(/^重み/);
    await user.clear(weights[0]!);
    await user.type(weights[0]!, "3");
    await fillPeriod(screen);
    expect(screen.getByText("期間 7日間")).toBeTruthy();
    await user.type(screen.getByLabelText("即決価格（任意）"), "120.5");
    await user.type(screen.getByLabelText("残り秒数"), "300");
    await user.type(screen.getByLabelText("延長する秒数"), "60");
    await user.type(screen.getByLabelText("延長の回数"), "3");

    await user.click(screen.getByRole("button", { name: "出品を追加" }));
    const second = within(await screen.findByRole("region", { name: "出品 2" }));
    await user.type(second.getByLabelText("商品名"), "設計の相談");
    await addItems(user, second, ["環境保全"]);
    expect(second.queryByLabelText(/^重み/)).toBeNull();
    await fillPeriod(second);
    await user.clear(second.getByLabelText("販売数量"));
    await user.type(second.getByLabelText("販売数量"), "2");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const heading = await screen.findByRole("heading", { name: "内容の確認" });
    expect(document.activeElement).toBe(heading);
    const review = within(screen.getByRole("region", { name: "内容の確認" }));
    expect(review.getAllByText("7日間")).toHaveLength(2);
    expect(review.getAllByText(/2027\/01\/01 10:00/)).toHaveLength(2);
    expect(review.getByText("残り300秒以内の入札で60秒延長（3回まで）")).toBeTruthy();
    expect(review.getAllByText(/説明が空です。/)).toHaveLength(1);
    expect(
      review.getByText("開始した後は、終了日時の変更も出品の取り消しもできません。"),
    ).toBeTruthy();
    // 非公開の評価軸の名前は、検索と選択のときにだけ表示する。
    expect(review.queryByText(/非公開の軸/)).toBeNull();
    expect(review.getByText("criterion-private")).toBeTruthy();
    expect(creations).toHaveLength(0);

    await user.click(review.getByRole("button", { name: "出品する" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/histories/created"));
    expect(router.state.location.state).toMatchObject({ createdAuctionCount: 2 });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(creations[0]!.request.headers.get("Idempotency-Key")).toBeTruthy();
    expect(creations[0]!.body).toEqual({
      auctions: [
        {
          title: "木の椅子",
          description: "郵送します。",
          externalUrls: ["https://example.com/a", "https://example.com/b"],
          pointsConnectionId: "connection-1",
          pointPackages: [{ pointPackageId: "package-1", weight: 3 }],
          evaluationCriteria: [{ evaluationCriterionId: "criterion-private", weight: 1 }],
          quantity: 1,
          startsAt: "2026-12-25T01:00:00.000Z",
          endsAt: "2027-01-01T01:00:00.000Z",
          buyNowPrice: "120.5",
          extensionThresholdSeconds: 300,
          extensionDurationSeconds: 60,
          maxExtensions: 3,
        },
        {
          title: "設計の相談",
          description: null,
          externalUrls: [],
          pointsConnectionId: "connection-1",
          pointPackages: [],
          evaluationCriteria: [{ evaluationCriterionId: "criterion-1", weight: 1 }],
          quantity: 2,
          startsAt: "2026-12-25T01:00:00.000Z",
          endsAt: "2027-01-01T01:00:00.000Z",
          buyNowPrice: null,
          extensionThresholdSeconds: null,
          extensionDurationSeconds: null,
          maxExtensions: null,
        },
      ],
    });
  });

  it("候補は、検索ボタンかEnterを押したときだけ取得する", async () => {
    const searches = mockListing();
    const { user } = await renderApp("/auctions/new");

    await user.type(await screen.findByRole("searchbox", { name: /検索語/ }), "環境");
    expect(searches).toHaveLength(0);
    await user.keyboard("{Enter}");
    const candidate = (await screen.findByText("環境保全")).closest("li")!;
    expect(candidate.textContent).toContain("criterion-1");
    expect(candidate.textContent).toContain("評価軸");
    expect(candidate.textContent).toContain("緑を守る活動");
    expect(candidate.textContent).toContain("即決価格を設定できません");
    expect(searches.map(({ body }) => body)).toEqual([{ q: "環境", page: 1 }]);

    await user.click(screen.getByRole("button", { name: "次のページ" }));
    await waitFor(() => expect(searches.at(-1)!.body).toEqual({ q: "環境", page: 2 }));
    await user.clear(screen.getByRole("searchbox", { name: /検索語/ }));
    await user.click(screen.getByRole("button", { name: "検索" }));
    await waitFor(() => expect(searches.at(-1)!.body).toEqual({ page: 1 }));
  });

  it("名義を選び直すと、選んだ評価軸とパッケージを外す", async () => {
    mockListing({
      connections: [
        CONNECTION,
        { ...CONNECTION, pointsConnectionId: "connection-2", pointsUserId: "points-user-2" },
      ],
    });
    const { user } = await renderApp("/auctions/new");

    await screen.findByLabelText("商品名");
    await addItems(user, screen, ["環境保全"]);
    expect(screen.getAllByRole("button", { name: "環境保全を外す" }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /出品に使うPoints名義/ }));
    await user.click(await screen.findByRole("option", { name: /points-user-2/ }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "環境保全を外す" })).toBeNull(),
    );
  });

  it("入力の誤りを項目ごとに示し、確認へ進まない", async () => {
    mockListing();
    const { user } = await renderApp("/auctions/new");

    await user.type(await screen.findByLabelText("参考URL（任意）"), "http://example.com");
    await fillPeriod(screen, "2027-01-01T10:00", "2026-12-25T10:00");
    await user.type(screen.getByLabelText("残り秒数"), "300");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    await waitFor(() => expect(describeField("商品名")).toContain("入力してください。"));
    expect(document.activeElement).toBe(screen.getByLabelText("商品名"));
    expect(describeField("参考URL（任意）")).toContain("書式が違います。");
    expect(describeField("開始")).toContain("開始日時は、終了日時より前にしてください。");
    expect(describeField("延長する秒数")).toContain("入力してください。");
    expect(screen.getByText("評価軸かパッケージを1つ以上選んでください。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "内容の確認" })).toBeNull();
  });

  it("サーバーの誤りを、どの出品のどの項目か分かるように示し、入力に戻れる", async () => {
    mockListing();
    const creations = mockApi("POST", "/auctions", () =>
      creations.length === 1
        ? problemResponse(503, "DEPENDENCY_UNAVAILABLE")
        : problemResponse(422, "VALIDATION_FAILED", {
            errors: [
              {
                field: "auctions.1.buyNowPrice",
                code: "PRICE_NOT_MULTIPLE_OF_TICK",
                message: "",
                packageTick: "2.5",
              },
              {
                field: "auctions.0.evaluationCriteria.0.evaluationCriterionId",
                code: "POINTS_ITEM_INACTIVE",
                message: "",
              },
            ],
          }),
    );
    const { user } = await renderApp("/auctions/new");
    await fillAuction(user, await screen.findByLabelText("商品名").then(() => screen), "椅子");
    await user.click(screen.getByRole("button", { name: "出品を追加" }));
    await fillAuction(user, within(await screen.findByRole("region", { name: "出品 2" })), "机");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    await user.click(await screen.findByRole("button", { name: "出品する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("連携しているサービス");
    await user.click(screen.getByRole("button", { name: "出品する" }));
    await screen.findByText(
      "出品 2の即決価格（任意） / 入札の単位の倍数にしてください。入札の単位は2.5です。",
    );
    expect(screen.getByText("出品 1の評価軸 criterion-1 / 停止中のため使えません。")).toBeTruthy();
    // 内容が同じ再試行は、同じキーで送る。
    const keys = creations.map(({ request }) => request.headers.get("Idempotency-Key"));
    expect(keys[0]).toBe(keys[1]);

    await user.click(screen.getByRole("button", { name: "入力に戻る" }));
    expect(screen.getByText(/停止中のため使えません。/)).toBeTruthy();
    expect(screen.getAllByLabelText<HTMLInputElement>("商品名")[1]!.value).toBe("机");
  });

  it("名義の連携が切れていたら、連携の画面へ案内する", async () => {
    mockListing();
    mockApi("POST", "/auctions", () => problemResponse(403, "POINTS_LINK_REQUIRED"));
    const { user } = await renderApp("/auctions/new");
    await fillAuction(user, await screen.findByLabelText("商品名").then(() => screen), "椅子");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "出品する" }));

    const link = await screen.findByRole("link", { name: "Points連携を開く" });
    expect(link.getAttribute("href")).toBe("/settings/points-connection");
  });

  it("言語を切り替えても入力と確認を保ち、離れる前に破棄を確かめる", async () => {
    mockListing();
    const { user } = await renderApp("/auctions/new");
    await fillAuction(user, await screen.findByLabelText("商品名").then(() => screen), "椅子");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await screen.findByRole("heading", { name: "内容の確認" });

    setLanguage("en");
    await screen.findByRole("heading", { name: "Review" });
    expect(screen.getByText("7 days")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Back to input" }));
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("椅子");
    await user.click(screen.getByRole("link", { name: "CSV" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard your input?" })).toBeTruthy();
  });

  it.each([
    ["連携がない", [], true, "出品するには、Pointsとの連携が必要です。"],
    ["再認可が要る", [{ isActive: false }], true, "出品するには、Pointsの再認可が必要です。"],
    ["新規の出品を止めた", [{}], false, "連携している接続先では、新しい出品を受け付けていません。"],
  ])("使える名義がない理由を示す：%s", async (_, overrides, acceptsNewAuctions, message) => {
    mockListing({
      connections: overrides.map((override) => ({ ...CONNECTION, ...override })),
      acceptsNewAuctions,
    });
    await renderApp("/auctions/new");
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByLabelText("商品名")).toBeNull();
  });

  it("連携の画面へ移る前に、戻る画面を覚える", async () => {
    mockListing({ connections: [] });
    const { user, router } = await renderApp("/auctions/new");
    await user.click(await screen.findByRole("link", { name: "Pointsと連携する" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/points-connection"));
    expect(readReturnPath()).toBe("/auctions/new");
  });

  it("未ログインでは、ログインを案内する", async () => {
    mockAuth();
    await renderApp("/auctions/new");
    expect(await screen.findByText("この画面を使うには、ログインしてください。")).toBeTruthy();
  });
});

// --------------------------------------------------

type User = Awaited<ReturnType<typeof renderApp>>["user"];
type Scope = Pick<typeof screen, "getByLabelText" | "getByRole" | "findByRole">;

const CONNECTION = {
  pointsConnectionId: "connection-1",
  providerId: "points-standard",
  providerDisplayName: "Freeism Points",
  pointsUserId: "points-user-1",
  isActive: true,
};

/** ログイン中の本人と、名義・接続先・候補を用意する。戻り値には、候補の検索が順に入る。 */
function mockListing({
  connections = [CONNECTION],
  acceptsNewAuctions = true,
}: { connections?: object[]; acceptsNewAuctions?: boolean } = {}) {
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  mockApi("QUERY", "/me/points-connections", () => dataResponse(connections));
  mockApi("QUERY", "/points-providers", () =>
    dataResponse([
      { providerId: "points-standard", providerDisplayName: "Freeism Points", acceptsNewAuctions },
    ]),
  );
  mockApi("QUERY", "/me/auctions", () => pageResponse([]));
  return mockApi("QUERY", "/me/points-connections/:id/search", ({ body }) =>
    pageResponse(
      [
        createItem({ type: "POINT_PACKAGE", id: "package-1", name: "基本パッケージ" }),
        createItem({
          id: "criterion-1",
          name: "環境保全",
          description: "緑を守る活動",
          buyNowEnabled: false,
        }),
        createItem({ id: "criterion-private", name: "非公開の軸", isPublic: false }),
      ],
      { page: (body as { page: number }).page, hasNext: true },
    ),
  );
}

function createItem(overrides: object) {
  return {
    type: "EVALUATION_CRITERION",
    isPublic: true,
    status: "ACTIVE",
    editable: false,
    description: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    minimumUnit: null,
    transferEnabled: null,
    exchangeEnabled: null,
    buyNowEnabled: null,
    autoDistributionMode: null,
    ...overrides,
  };
}

async function addItems(user: User, scope: Scope, names: string[]) {
  await user.click(scope.getByRole("button", { name: "検索" }));
  for (const name of names) {
    await user.click(await scope.findByRole("button", { name: `${name}を追加` }));
  }
}

async function fillPeriod(scope: Scope, start = "2026-12-25T10:00", end = "2027-01-01T10:00") {
  fireEvent.change(scope.getByLabelText("開始"), { target: { value: start } });
  fireEvent.change(scope.getByLabelText("終了"), { target: { value: end } });
}

async function fillAuction(user: User, scope: Scope, title: string) {
  await user.type(scope.getByLabelText("商品名"), title);
  await addItems(user, scope, ["環境保全"]);
  await fillPeriod(scope);
}

/** 入力欄に結び付いた、説明と誤りの文。 */
function describeField(label: string): string {
  const ids = screen.getByLabelText(label).getAttribute("aria-describedby") ?? "";
  return ids
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .join(" ");
}
