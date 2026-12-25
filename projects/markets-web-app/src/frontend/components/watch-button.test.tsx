import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { mockApi, problemResponse } from "../test/support/mock-api.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderComponent } from "../test/support/render-app.tsx";
import { WatchButton } from "./watch-button.tsx";

const NAME = "「木の椅子」をウォッチリストに入れる";

describe("ウォッチリストの星", () => {
  it("押すたびに、追加と解除を送る", async () => {
    mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
    const additions = mockApi("PUT", "/me/watchlist/auction-1", () => noContent());
    const removals = mockApi("DELETE", "/me/watchlist/auction-1", () => noContent());
    const { user } = await renderComponent(<WatchButton {...AUCTION} isWatched={false} />);

    await user.click(await screen.findByRole("button", { name: NAME, pressed: false }));
    await waitFor(() => expect(additions).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: NAME, pressed: true }));
    expect(await screen.findByRole("button", { name: NAME, pressed: false })).toBeTruthy();
    await waitFor(() => expect(removals).toHaveLength(1));
    expect(additions).toHaveLength(1);
  });

  it("失敗したら、元の状態に戻して理由を示す", async () => {
    mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
    mockApi("PUT", "/me/watchlist/auction-1", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    const { user } = await renderComponent(<WatchButton {...AUCTION} isWatched={false} />);

    await user.click(await screen.findByRole("button", { name: NAME }));
    expect((await screen.findByRole("alert")).textContent).toContain("見つかりませんでした。");
    expect(screen.getByRole("button", { name: NAME, pressed: false })).toBeTruthy();
  });

  it("未ログインで押すと、ログインを案内する", async () => {
    mockAuth();
    const { user } = await renderComponent(<WatchButton {...AUCTION} isWatched={null} />);

    await user.click(await screen.findByRole("button", { name: NAME }));
    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
  });
});

const AUCTION = { auctionId: "auction-1", title: "木の椅子" };

function noContent() {
  return new Response(null, { status: 204 });
}
