import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import { setLanguage } from "../../i18n/language.ts";
import {
  type ApiCall,
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const FILE = createFile("木の椅子", "auctions.csv", 1);

describe("CSV出品", () => {
  it("ファイルの内容を行ごとに確認してから、すべて出品する", async () => {
    mockSeller();
    const previews = mockApi("QUERY", "/auctions/import/preview", () =>
      dataResponse(
        createPreview([
          {},
          {
            row: 4,
            title: "設計の相談",
            hasDescription: false,
            buyNowPrice: null,
            extensionThresholdSeconds: null,
            extensionDurationSeconds: null,
            maxExtensions: null,
            packageNames: [],
          },
        ]),
      ),
    );
    const imports = mockApi("POST", "/auctions/import", () =>
      dataResponse(
        [
          { auctionId: "auction-1", version: 1 },
          { auctionId: "auction-2", version: 1 },
        ],
        201,
      ),
    );
    const { router } = await openImport();

    const heading = await screen.findByRole("heading", { name: "内容の確認（2件）" });
    expect(document.activeElement).toBe(heading);
    const [first, second] = screen.getAllByRole("group").map((row) => within(row));
    expect(first!.getByText("2行目")).toBeTruthy();
    expect(first!.getByText("7日間")).toBeTruthy();
    expect(first!.getByText("基本パッケージ")).toBeTruthy();
    expect(first!.getByText("環境保全")).toBeTruthy();
    expect(first!.getByText("2.5")).toBeTruthy();
    expect(first!.getByText("1,000")).toBeTruthy();
    expect(first!.getByText("残り300秒以内の入札で60秒延長（3回まで）")).toBeTruthy();
    expect(first!.getByText(/Freeism Points/).textContent).toContain("connection-1");
    expect(first!.queryByText(/説明が空です。/)).toBeNull();
    expect(second!.getByText("4行目")).toBeTruthy();
    expect(second!.getByText(/説明が空です。/)).toBeTruthy();
    expect(
      screen.getByText("開始した後は、終了日時の変更も出品の取り消しもできません。"),
    ).toBeTruthy();
    expect(await readFile(previews[0]!.request)).toBe("title\n木の椅子\n");
    expect(imports).toHaveLength(0);

    screen.getByRole("button", { name: "すべて出品する" }).click();
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/histories/created"));
    expect(router.state.location.state).toMatchObject({ createdAuctionCount: 2 });
    const form = await imports[0]!.request.formData();
    expect(form.get("validationHash")).toBe("hash-1");
    expect(await (form.get("file") as File).text()).toBe("title\n木の椅子\n");
    expect(imports[0]!.request.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("すべての誤りを、行・列・内容で一覧にし、同じファイルを選び直せる", async () => {
    mockSeller();
    let isFixed = false;
    mockApi("QUERY", "/auctions/import/preview", () =>
      isFixed
        ? dataResponse(createPreview([{}]))
        : problemResponse(422, "VALIDATION_FAILED", {
            errors: [
              { row: 2, field: "startsAt", code: "INVALID_PERIOD", message: "" },
              {
                row: 3,
                field: "buyNowPrice",
                code: "PRICE_NOT_MULTIPLE_OF_TICK",
                message: "",
                packageTick: "10",
              },
              { row: 5, code: "CSV_COLUMN_COUNT_MISMATCH", message: "" },
              { field: "file", code: "CSV_TOO_MANY_ROWS", message: "" },
            ],
          }),
    );
    const { user } = await openImport();

    const heading = await screen.findByRole("heading", { name: "4か所に誤りがあります" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("1件でも誤りがあると、どの行も出品しません。")).toBeTruthy();
    const table = screen.getByRole("table", { name: "4か所に誤りがあります" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map(readCells)).toEqual([
      ["2", "startsAt", "開始日時は、終了日時より前にしてください。"],
      ["3", "buyNowPrice", "入札の単位の倍数にしてください。入札の単位は10です。"],
      ["5", "", "列の数が、見出しと違います。"],
      ["", "ファイル", "行の数が多すぎます。"],
    ]);

    isFixed = true;
    await user.click(screen.getByRole("button", { name: "CSVファイルを選ぶ" }));
    await user.upload(getFileInput(), FILE);
    expect(await screen.findByRole("heading", { name: "内容の確認（1件）" })).toBeTruthy();
    expect(screen.queryByRole("table", { name: "4か所に誤りがあります" })).toBeNull();
  });

  it("確認した後に内容が変わったら、最新の内容で確認し直す", async () => {
    mockSeller();
    const previews = mockApi("QUERY", "/auctions/import/preview", () =>
      dataResponse({
        ...createPreview([{ packageTick: previews.length === 1 ? "2.5" : "5" }]),
        validationHash: `hash-${previews.length}`,
      }),
    );
    const imports = mockApi("POST", "/auctions/import", () =>
      problemResponse(409, "CONFIRMATION_CHANGED"),
    );
    const { user } = await openImport();

    await user.click(await screen.findByRole("button", { name: "すべて出品する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("最新の内容を表示しました");
    await user.click(screen.getByRole("button", { name: "すべて出品する" }));
    await waitFor(() => expect(imports).toHaveLength(2));
    expect((await imports[1]!.request.formData()).get("validationHash")).toBe("hash-2");
    const keys = listKeys(imports);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("応答を受け取れなければ、同じ内容のファイルを選び直しても同じキーで送り、二重に出品しない", async () => {
    mockSeller();
    mockApi("QUERY", "/auctions/import/preview", () => dataResponse(createPreview([{}])));
    let isLost = true;
    const imports = mockApi("POST", "/auctions/import", () =>
      isLost ? HttpResponse.error() : dataResponse([{ auctionId: "auction-1", version: 1 }], 201),
    );
    const { user, router } = await openImport();
    const confirm = async () =>
      user.click(await screen.findByRole("button", { name: "すべて出品する" }));

    await confirm();
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "入力に戻る" }));
    isLost = false;
    // 書き出し直すなどで、名前と更新日時だけが変わったファイル。
    await user.upload(getFileInput(), createFile("木の椅子", "auctions (1).csv", 2));
    await confirm();
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/histories/created"));

    // 完了した後に、わざと同じ内容でもう一度出品する。
    await router.navigate({ to: "/auctions/import" });
    await screen.findByRole("button", { name: "CSVファイルを選ぶ" });
    await user.upload(getFileInput(), FILE);
    await confirm();
    await waitFor(() => expect(imports).toHaveLength(3));

    const [lost, retry, again] = listKeys(imports);
    expect(retry).toBe(lost);
    expect(again).not.toBe(lost);
  });

  it("名前・大きさ・更新日時が同じでも、内容が違うファイルは新しいキーで送る", async () => {
    mockSeller();
    mockApi("QUERY", "/auctions/import/preview", () => dataResponse(createPreview([{}])));
    const imports = mockApi("POST", "/auctions/import", () => HttpResponse.error());
    const { user } = await openImport(createFile("木の椅子", "auctions.csv", 1));

    await user.click(await screen.findByRole("button", { name: "すべて出品する" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "入力に戻る" }));
    await user.upload(getFileInput(), createFile("木の椅孑", "auctions.csv", 1));
    await user.click(await screen.findByRole("button", { name: "すべて出品する" }));
    await waitFor(() => expect(imports).toHaveLength(2));
    const [first, second] = listKeys(imports);
    expect(second).not.toBe(first);
  });

  it("確認し直した内容に誤りがあれば、出品を止めたことを知らせる", async () => {
    mockSeller();
    const previews = mockApi("QUERY", "/auctions/import/preview", () =>
      previews.length === 1
        ? dataResponse(createPreview([{}]))
        : problemResponse(422, "VALIDATION_FAILED", {
            errors: [
              { row: 2, field: "evaluationCriteria", code: "POINTS_ITEM_INACTIVE", message: "" },
            ],
          }),
    );
    mockApi("POST", "/auctions/import", () => problemResponse(409, "CONFIRMATION_CHANGED"));
    const { user } = await openImport();

    await user.click(await screen.findByRole("button", { name: "すべて出品する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("出品を止めました");
    expect(screen.getByRole("heading", { name: "1か所に誤りがあります" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "すべて出品する" })).toBeNull();
  });

  it("5MiBを超えるファイルは、送らずに案内する", async () => {
    mockSeller();
    const previews = mockApi("QUERY", "/auctions/import/preview", () => dataResponse(null));
    await openImport(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.csv"));
    expect((await screen.findByRole("alert")).textContent).toContain("5MiBまで");
    expect(previews).toHaveLength(0);
  });

  it("言語を切り替えても確認を保ち、離れる前に破棄を確かめる", async () => {
    mockSeller();
    const previews = mockApi("QUERY", "/auctions/import/preview", () =>
      dataResponse(createPreview([{}])),
    );
    const { user } = await openImport();
    await screen.findByRole("heading", { name: "内容の確認（1件）" });

    setLanguage("en");
    await screen.findByRole("heading", { name: "Review (1)" });
    expect(previews).toHaveLength(1);
    await user.click(screen.getByRole("link", { name: "Form" }));
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Review (1)" })).toBeTruthy();
  });

  it("CSVのタブを現在地とし、列名と書式を案内する", async () => {
    mockSeller();
    await renderApp("/auctions/import");
    const tabs = within(await screen.findByRole("navigation", { name: "出品の方法" }));
    expect(tabs.getByRole("link", { current: "page" }).textContent).toBe("CSV");
    const table = await screen.findByRole("table", { name: "列" });
    const columns = within(table).getAllByRole("row").slice(1).map(readCells);
    expect(columns.map(([name]) => name)).toEqual([
      "title",
      "description",
      "externalUrls",
      "pointsConnectionId",
      "pointPackages",
      "evaluationCriteria",
      "quantity",
      "startsAt",
      "endsAt",
      "buyNowPrice",
      "extensionThresholdSeconds",
      "extensionDurationSeconds",
      "maxExtensions",
    ]);
    expect(columns[6]).toEqual(["quantity", "必須", "1〜500"]);
  });
});

// --------------------------------------------------

function mockSeller() {
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  mockApi("QUERY", "/me/auctions", () => pageResponse([]));
}

function createFile(title: string, name: string, lastModified: number) {
  return new File([`title\n${title}\n`], name, { type: "text/csv", lastModified });
}

function listKeys(calls: ApiCall[]) {
  return calls.map(({ request }) => request.headers.get("Idempotency-Key"));
}

/** 画面を開き、CSVファイルを選ぶ。 */
async function openImport(file = FILE) {
  const app = await renderApp("/auctions/import");
  await screen.findByRole("button", { name: "CSVファイルを選ぶ" });
  await app.user.upload(getFileInput(), file);
  return app;
}

/** ボタンの裏の、ファイルの入力欄。 */
function getFileInput() {
  return document.querySelector<HTMLInputElement>("input[type=file]")!;
}

async function readFile(request: Request): Promise<string> {
  return ((await request.formData()).get("file") as File).text();
}

function readCells(row: HTMLElement): string[] {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

function createPreview(rows: object[]) {
  return {
    validationHash: "hash-1",
    rows: rows.map((row) => ({
      row: 2,
      title: "木の椅子",
      hasDescription: true,
      quantity: 3,
      startsAt: "2026-12-25T01:00:00.000Z",
      endsAt: "2027-01-01T01:00:00.000Z",
      buyNowPrice: "1000",
      extensionThresholdSeconds: 300,
      extensionDurationSeconds: 60,
      maxExtensions: 3,
      pointsConnectionId: "connection-1",
      providerDisplayName: "Freeism Points",
      packageNames: ["基本パッケージ"],
      components: [{ evaluationCriterionId: "criterion-1", name: "環境保全", weight: 1 }],
      packageTick: "2.5",
      ...row,
    })),
  };
}
