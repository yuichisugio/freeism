import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { setLanguage } from "../../i18n/language.ts";
import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const VIEWER = { userId: "user-a", name: "青葉" };
const TOKEN = "clm_8fJ29xLmQp7vR4sAzK6TnY";

/** 精算の画面を開く。 */
async function openSettlement(overrides: Partial<Settlement> = {}) {
  mockAuth({ accounts: [VIEWER] });
  mockApi("QUERY", "/settlements/settlement-1", () => dataResponse(createSettlement(overrides)));
  const app = await renderApp("/settlements/settlement-1");
  await screen.findByRole("heading", { level: 1, name: "木の椅子" });
  return app;
}

const readMain = () => screen.getByRole("main").textContent;

describe("精算の状態", () => {
  afterEach(() => vi.useRealTimers());

  it("精算中は5秒ごとに取り直し、確定したら止める", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockAuth({ accounts: [VIEWER] });
    let status: Settlement["status"] = "DEBITING";
    const calls = mockApi("QUERY", "/settlements/settlement-1", () =>
      dataResponse(
        createSettlement(
          status === "DEBITING" ? { status, isBuyNow: true, debitedAt: null, winners: [] } : {},
        ),
      ),
    );
    await renderApp("/settlements/settlement-1");

    expect(await screen.findByText(/精算しています/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "落札証明" })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(calls).toHaveLength(2));

    status = "SETTLED";
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await screen.findByRole("heading", { name: "落札証明" })).toBeTruthy();
    expect(screen.queryByText(/精算しています/)).toBeNull();
    const settledCallCount = calls.length;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(calls).toHaveLength(settledCallCount);
  });

  it("失敗した精算では、落札者に必要額・確かめ方・連絡先を示す", async () => {
    await openSettlement({ status: "SETTLEMENT_FAILED", debitedAt: null });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Pointsの「履歴」");
    expect(alert.textContent).toContain("settlement-1");
    expect(within(alert).getByRole("link").getAttribute("href")).toBe("/privacy#contact");
    expect(readMain()).toContain("1,600");
    expect(screen.queryByRole("heading", { name: "落札証明" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "評価" })).toBeNull();
    expect(screen.queryByRole("button", { name: "バッジのMarkdownをコピー" })).toBeNull();
  });

  it("失敗した精算では、出品者に不成立だけを示す", async () => {
    await openSettlement({
      status: "SETTLEMENT_FAILED",
      debitedAt: null,
      seller: VIEWER,
      winners: [],
    });

    expect(screen.getByRole("alert").textContent).toContain("落札は成立していません");
    expect(readMain()).not.toContain("Pointsの「履歴」");
  });

  it("成立しなかった購入では、理由を示す", async () => {
    await openSettlement({
      status: "FAILED_RESTORED",
      isBuyNow: true,
      debitedAt: null,
      winners: [],
      myRejectionReason: "AUTHORIZATION_UNAVAILABLE",
    });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("購入は成立しませんでした。");
    expect(alert.textContent).toContain("Points連携の認可が無効");
  });

  it("当事者でなければ、見つからないことを示す", async () => {
    mockAuth({ accounts: [VIEWER] });
    mockApi("QUERY", "/settlements/settlement-1", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    await renderApp("/settlements/settlement-1");

    expect((await screen.findByRole("alert")).textContent).toContain("見つかりませんでした。");
  });
});

describe("確定した精算", () => {
  it("落札者に、必要額と、対面でも見せられる落札証明を表示する", async () => {
    await openSettlement();

    const claim = screen.getByRole("heading", { name: "落札証明" }).closest("section")!;
    for (const text of ["木の椅子", "auction-1", "凛", "青葉", "2026/01/02 09:00", "2個"]) {
      expect(claim.textContent).toContain(text);
    }
    const amounts = screen.getByRole("heading", { name: "必要額" }).closest("section")!;
    expect(amounts.textContent).toContain("1,600");
    expect(amounts.textContent).toContain("criterion-secret");
  });

  it("出品者に、落札者の全員とプロフィールへのリンクを表示し、発行とバッジは出さない", async () => {
    await openSettlement({
      seller: VIEWER,
      winners: [
        createWinner({ userId: "user-b", name: "健" }),
        createWinner({ userId: "user-c", name: "澪", unitPrice: "1100" }),
      ],
    });

    const claim = screen.getByRole("heading", { name: "落札証明" }).closest("section")!;
    const table = within(within(claim).getByRole("table"));
    expect(table.getByRole("link", { name: "健" }).getAttribute("href")).toBe("/users/user-b");
    expect(table.getByRole("row", { name: /澪/ }).textContent).toContain("1,100");
    expect(screen.queryByRole("button", { name: "検証用URLを発行" })).toBeNull();
    expect(screen.queryByRole("button", { name: "バッジのMarkdownをコピー" })).toBeNull();
  });

  it("落札者がいなければ、その旨を示し、評価を出さない", async () => {
    await openSettlement({ seller: VIEWER, winners: [], debitedAt: null });

    expect(screen.getByText("落札者はいませんでした。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "評価" })).toBeNull();
  });

  it("バッジのMarkdownをコピーする", async () => {
    const { user } = await openSettlement();
    await user.click(screen.getByRole("button", { name: "バッジのMarkdownをコピー" }));

    expect(await screen.findByText("コピーしました。")).toBeTruthy();
    const markdown = await navigator.clipboard.readText();
    const imageUrl = new URL(/^!\[.+\]\((.+)\)$/.exec(markdown)![1]!);
    expect(imageUrl.origin + imageUrl.pathname).toBe("https://img.shields.io/endpoint");
    expect(Object.fromEntries(imageUrl.searchParams)).toEqual({
      url: `${location.origin}/api/v1/auctions/auction-1/winners/user-a/badge`,
    });
  });
});

describe("検証用URLの発行", () => {
  it("発行した直後だけURLと証明コードを示し、開き直すと表示しない", async () => {
    const issueCalls = mockApi("POST", "/claims", () =>
      dataResponse({ claimId: "claim-1", token: TOKEN }, 201),
    );
    const { user, router } = await openSettlement();

    expect(screen.getByText("発行し直すと、前のURLは使えなくなります。")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "検証用URLを発行" }));

    const url = `${location.origin}/claims/verify?token=${TOKEN}`;
    expect(await screen.findByText(url)).toBeTruthy();
    expect(screen.getByText(`落札証明コード: ${TOKEN}`)).toBeTruthy();
    const notice = screen
      .getByText("外部ECサイトの注文メモに、以下のURLを貼り付けてください")
      .closest('[role="status"]');
    expect(document.activeElement).toBe(notice);
    expect(issueCalls[0]!.body).toEqual({ settlementId: "settlement-1" });

    await user.click(screen.getByRole("button", { name: "URLをコピー" }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(url));
    await user.click(screen.getByRole("button", { name: "証明コードをコピー" }));
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe(`落札証明コード: ${TOKEN}`),
    );

    act(() => setLanguage("en"));
    expect(screen.getByText(url)).toBeTruthy();
    act(() => setLanguage("ja"));

    await router.navigate({ to: "/help" });
    await router.navigate({ href: "/settlements/settlement-1" });
    await screen.findByRole("button", { name: "検証用URLを発行" });
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("発行に失敗したら、理由を示す", async () => {
    mockApi("POST", "/claims", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    const { user } = await openSettlement();
    await user.click(screen.getByRole("button", { name: "検証用URLを発行" }));

    expect((await screen.findByRole("alert")).textContent).toContain("見つかりませんでした。");
  });
});

describe("相互評価", () => {
  it("落札者が、星とコメントで出品者を評価する", async () => {
    const calls = mockApi("PUT", "/settlements/settlement-1/winners/user-a/review", ({ body }) =>
      dataResponse(body),
    );
    const { user } = await openSettlement();

    await user.click(screen.getByRole("button", { name: "評価を保存" }));
    expect(await screen.findByText("星を選んでください。")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "星1" }));
    expect(calls).toHaveLength(0);

    await user.click(screen.getByRole("radio", { name: "星4" }));
    await user.type(screen.getByRole("textbox", { name: "コメント（任意）" }), "丁寧でした");
    await user.click(screen.getByRole("button", { name: "評価を保存" }));

    expect(await screen.findByText("評価を保存しました。")).toBeTruthy();
    expect(calls[0]!.body).toEqual({ rating: 4, comment: "丁寧でした" });
  });

  it("保存した後に元の内容へ戻しても、案内を出し直さず、続きを入力できる", async () => {
    mockApi("PUT", "/settlements/settlement-1/winners/user-a/review", ({ body }) =>
      dataResponse(body),
    );
    const { user } = await openSettlement();
    const comment = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "コメント（任意）",
    });
    const save = async () => {
      await user.click(screen.getByRole("button", { name: "評価を保存" }));
      await screen.findByText("評価を保存しました。");
    };
    await user.click(screen.getByRole("radio", { name: "星4" }));
    await user.type(comment, "丁寧");
    await save();

    await user.type(comment, "で{Backspace}でした");
    expect(comment.value).toBe("丁寧でした");
    expect(document.activeElement).toBe(comment);
    await save();

    await user.click(screen.getByRole("radio", { name: "星5" }));
    await user.click(screen.getByRole("radio", { name: "星4" }));
    expect(screen.queryByText("評価を保存しました。")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "星4" }));
  });

  it("保存した評価を直せて、受けた評価も見られる", async () => {
    await openSettlement({
      winners: [
        createWinner({
          review: { rating: 3, comment: "普通でした" },
          receivedReview: { rating: 5, comment: "すばやい対応でした" },
        }),
      ],
    });

    expect((screen.getByRole("radio", { name: "星3" }) as HTMLInputElement).checked).toBe(true);
    expect(
      (screen.getByRole("textbox", { name: "コメント（任意）" }) as HTMLTextAreaElement).value,
    ).toBe("普通でした");
    const received = screen.getByText("すばやい対応でした").parentElement!;
    expect(received.textContent).toContain("受けた評価 星5");
  });

  it("出品者は、落札者ごとに評価し、言語を切り替えても入力を保つ", async () => {
    const calls = mockApi("PUT", "/settlements/settlement-1/winners/user-c/review", ({ body }) =>
      dataResponse(body),
    );
    const { user } = await openSettlement({
      seller: VIEWER,
      winners: [
        createWinner({ userId: "user-b", name: "健" }),
        createWinner({ userId: "user-c", name: "澪" }),
      ],
    });

    await user.click(screen.getByRole("button", { name: "澪を評価する" }));
    expect(document.activeElement).toBe(screen.getByRole("form", { name: "澪を評価する" }));
    await user.click(screen.getByRole("radio", { name: "星5" }));
    act(() => setLanguage("en"));
    expect((screen.getByRole("radio", { name: "5 stars" }) as HTMLInputElement).checked).toBe(true);
    act(() => setLanguage("ja"));
    await user.click(screen.getByRole("button", { name: "評価を保存" }));

    expect(await screen.findByText("評価を保存しました。")).toBeTruthy();
    expect(calls[0]!.body).toEqual({ rating: 5, comment: "" });
  });
});

function createWinner(
  overrides: Partial<Settlement["winners"][number]> = {},
): Settlement["winners"][number] {
  return {
    ...VIEWER,
    quantity: 2,
    unitPrice: "1200",
    components: [
      { evaluationCriterionId: "criterion-1", name: "環境保全", requiredAmount: "1600" },
      { evaluationCriterionId: "criterion-secret", name: null, requiredAmount: "800" },
    ],
    review: null,
    receivedReview: null,
    ...overrides,
  };
}

function createSettlement(overrides: Partial<Settlement>): Settlement {
  return {
    settlementId: "settlement-1",
    auctionId: "auction-1",
    auctionTitle: "木の椅子",
    isBuyNow: false,
    status: "SETTLED",
    debitedAt: "2026-01-02T00:00:00.000Z",
    seller: { userId: "user-s", name: "凛" },
    winners: [createWinner()],
    myRejectionReason: null,
    ...overrides,
  };
}
