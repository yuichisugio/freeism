import { useQuery } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { dataResponse, mockApi, problemResponse } from "../test/support/mock-api.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderComponent } from "../test/support/render-app.tsx";
import { useApiMutation } from "./api-mutation.ts";
import { dataQuery } from "./api-query.ts";

describe("useApiMutation", () => {
  it("同じ内容の再試行では同じキー、完了した後と内容を変えた後は新しいキーを送る", async () => {
    mockAuth();
    let isFailing = true;
    const calls = mockApi("POST", "/auctions/auction-1/bids", () =>
      isFailing ? problemResponse(503, "DEPENDENCY_UNAVAILABLE") : dataResponse({}),
    );
    const { user } = await renderComponent(<BidButtons />);
    const send = async (name: string, count: number) => {
      await user.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(calls).toHaveLength(count));
      await screen.findByText("待機中");
    };

    await send("1", 1);
    await send("1", 2);
    await send("2", 3);
    isFailing = false;
    await send("2", 4);
    await send("2", 5);

    const [first, retry, changed, changedRetry, next] = calls.map(({ request }) =>
      request.headers.get("Idempotency-Key"),
    );
    expect(first).toBeTruthy();
    expect(retry).toBe(first);
    expect(changed).not.toBe(first);
    expect(changedRetry).toBe(changed);
    expect(next).not.toBe(changed);
  });

  it("確定に成功すると、表示中の内容を取り直す", async () => {
    mockAuth();
    let price = "1";
    mockApi("QUERY", "/auctions/auction-1", () => dataResponse({ price }));
    mockApi("POST", "/auctions/auction-1/bids", () => {
      price = "2";
      return dataResponse({});
    });
    const { user } = await renderComponent(
      <>
        <Price />
        <BidButtons />
      </>,
    );

    await screen.findByText("価格：1");
    await user.click(screen.getByRole("button", { name: "2" }));
    expect(await screen.findByText("価格：2")).toBeTruthy();
  });
});

function BidButtons() {
  const bid = useApiMutation<{ price: string }>((body) => ({
    method: "POST",
    path: "/auctions/auction-1/bids",
    body,
    isIdempotent: true,
  }));
  return (
    <>
      <p>{bid.isPending ? "送信中" : "待機中"}</p>
      <button onClick={() => bid.mutate({ price: "1" })}>1</button>
      <button onClick={() => bid.mutate({ price: "2" })}>2</button>
    </>
  );
}

function Price() {
  const { data } = useQuery(dataQuery<{ price: string }>("public", "/auctions/auction-1"));
  return <p>価格：{data?.price}</p>;
}
