import { describe, expect, it } from "vite-plus/test";

import { ApiError } from "../problem-details.ts";
import { parseAuctionCsv } from "./auction-csv.ts";

/**
 * CSV出品の解析と、行ごとの書式の検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */

const REQUIRED_CELLS = {
  title: "商品",
  pointsConnectionId: "c1",
  evaluationCriteria: "x",
  quantity: "1",
  startsAt: "2026-07-11T12:00:00Z",
  endsAt: "2026-07-12T12:00:00Z",
};

type Cells = Partial<
  Record<
    | keyof typeof REQUIRED_CELLS
    | "description"
    | "externalUrls"
    | "pointPackages"
    | "buyNowPrice"
    | "extensionThresholdSeconds"
    | "extensionDurationSeconds"
    | "maxExtensions",
    string
  >
>;

/** 必須の列に`rows`のどれかが使う列を足した、CSVの本文を作る。 */
function csv(...rows: Cells[]): string {
  const columns = [...new Set(Object.keys(Object.assign({}, REQUIRED_CELLS, ...rows)))];
  const lines = rows.map((row) => {
    const cells: Record<string, string> = { ...REQUIRED_CELLS, ...row };
    return columns.map((column) => `"${(cells[column] ?? "").replaceAll('"', '""')}"`).join(",");
  });
  return [columns.join(","), ...lines].join("\r\n");
}

function parse(content: string | Uint8Array<ArrayBuffer>) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return parseAuctionCsv(bytes);
}

function parseOne(cells: Cells) {
  return parse(csv(cells))[0]!.input;
}

/** 入力の誤りとして拒否されることを確かめ、説明を除いた誤りを返す。 */
function readErrors(content: string | Uint8Array<ArrayBuffer>) {
  try {
    parse(content);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    expect(error.code).toBe("VALIDATION_FAILED");
    return error.options.errors!.map(({ message: _message, ...rest }) => rest);
  }
  throw new Error("The CSV was accepted.");
}

// --------------------------------------------------

describe("ファイルの構文", () => {
  it("すべての列を、出品のAPIと同じ形に正規化する", () => {
    expect(
      parse(
        csv({
          title: ' "限定",商品 ',
          description: "1行目\r\n2行目",
          externalUrls: "https://EXAMPLE.com https://example.com/a",
          pointPackages: "p:3",
          evaluationCriteria: "x:2;y:1",
          quantity: "500",
          startsAt: "2026-07-11T21:00:00+09:00",
          buyNowPrice: "10.50",
          extensionThresholdSeconds: "60",
          extensionDurationSeconds: "120",
          maxExtensions: "5",
        }),
      ),
    ).toEqual([
      {
        row: 2,
        input: {
          title: '"限定",商品',
          description: "1行目\n2行目",
          externalUrls: ["https://example.com/", "https://example.com/a"],
          pointsConnectionId: "c1",
          pointPackages: [{ pointPackageId: "p", weight: 3 }],
          evaluationCriteria: [
            { evaluationCriterionId: "x", weight: 2 },
            { evaluationCriterionId: "y", weight: 1 },
          ],
          quantity: 500,
          startsAt: new Date("2026-07-11T12:00:00Z"),
          endsAt: new Date("2026-07-12T12:00:00Z"),
          buyNowPrice: "10.5",
          extensionThresholdSeconds: 60,
          extensionDurationSeconds: 120,
          maxExtensions: 5,
        },
      },
    ]);
  });

  it("任意の列は省け、空のセルは値がないものとする", () => {
    const empty = {
      description: null,
      externalUrls: [],
      pointPackages: [],
      buyNowPrice: null,
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
    };
    expect(parseOne({})).toMatchObject(empty);
    expect(
      parseOne({
        description: "",
        externalUrls: "",
        pointPackages: "",
        buyNowPrice: "",
        extensionThresholdSeconds: "",
        extensionDurationSeconds: "",
        maxExtensions: "",
      }),
    ).toMatchObject(empty);
  });

  it("BOM・改行の種類・列の順によらず、同じ内容として読む", () => {
    const columns = Object.keys(REQUIRED_CELLS);
    const cells = Object.values(REQUIRED_CELLS);
    const expected = parse(csv({}));
    for (const newline of ["\n", "\r\n", "\r"]) {
      expect(parse(`\uFEFF${columns.join(",")}${newline}${cells.join(",")}${newline}`)).toEqual(
        expected,
      );
    }
    expect(parse(`${columns.toReversed().join(",")}\n${cells.toReversed().join(",")}`)).toEqual(
      expected,
    );
  });

  it("行番号は、セルの中の改行では増やさず、読み飛ばした空行では増やす", () => {
    const [header, first, second] = csv(
      { description: "1行目\n2行目\r\n3行目" },
      { title: "次" },
    ).split(/\r\n(?=")/);
    const rows = parse([header, first, "", "", second, "", ""].join("\r\n"));
    expect(rows.map(({ row, input }) => [row, input.title])).toEqual([
      [2, "商品"],
      [5, "次"],
    ]);
  });

  it("表計算ソフトが残す、全セルが空の行を読み飛ばす", () => {
    const [header, row] = csv({}).split("\r\n");
    const blank = ",".repeat(header!.split(",").length - 1);

    const rows = parse([header, row, ...Array(1000).fill(blank), row, blank].join("\r\n"));

    expect(rows.map((parsed) => parsed.row)).toEqual([2, 1003]);
    expect(readErrors([header, blank].join("\r\n"))).toEqual([
      { field: "file", code: "CSV_NO_DATA_ROWS" },
    ]);
  });

  it("UTF-8でないファイルと、構文を解析できないファイルを拒否する", () => {
    // Shift_JISの「商品」。
    expect(readErrors(new Uint8Array([0x8f, 0xa4, 0x95, 0x69]))).toEqual([
      { field: "file", code: "CSV_ENCODING_INVALID" },
    ]);
    for (const broken of [`${csv({})}\r\n"閉じない`, csv({}).replace('"商品"', '"商"品"')]) {
      expect(readErrors(broken)).toEqual([{ field: "file", code: "CSV_MALFORMED" }]);
    }
  });

  it("データの行がないファイルと、空行を除いて1,000行を超えるファイルを拒否する", () => {
    for (const content of ["", csv(), `${csv()}\r\n\r\n`]) {
      expect(readErrors(content)).toEqual([{ field: "file", code: "CSV_NO_DATA_ROWS" }]);
    }
    const rows = Array.from({ length: 1001 }, () => ({}));
    expect(readErrors(csv(...rows))).toEqual([{ field: "file", code: "CSV_TOO_MANY_ROWS" }]);
    expect(parse(csv(...rows.slice(1)).replaceAll("\r\n", "\r\n\r\n"))).toHaveLength(1000);
  });
});

describe("列", () => {
  it("列名の重複・不足・未知を、見出しの行の誤りとして、行の誤りとともに返す", () => {
    expect(
      readErrors(
        [
          "title,title,Quantity,pointsConnectionId,evaluationCriteria,startsAt,endsAt",
          "商品,商品,1,c1,x:0,2026-07-11T12:00:00Z,2026-07-12T12:00:00Z",
        ].join("\n"),
      ),
    ).toEqual([
      { row: 1, field: "title", code: "CSV_HEADER_DUPLICATED" },
      { row: 1, field: "Quantity", code: "CSV_HEADER_UNKNOWN" },
      { row: 1, field: "quantity", code: "CSV_HEADER_MISSING" },
      { row: 2, field: "evaluationCriteria", code: "OUT_OF_RANGE" },
    ]);
  });

  it("入札ポイントの列は、どちらか1つを必要とする", () => {
    expect(
      readErrors(
        "title,pointsConnectionId,quantity,startsAt,endsAt\n商品,c1,1,2026-07-11T12:00:00Z,2026-07-12T12:00:00Z",
      ),
    ).toEqual([{ row: 1, field: "pointPackages", code: "CSV_HEADER_MISSING" }]);
  });

  it("見出しと列数が違う行も、ほかの行の誤りとともに返す", () => {
    const [header, row] = csv({}).split("\r\n");
    expect(
      readErrors([header, `${row},""`, '"商品"', row, row!.replace('"商品"', "")].join("\r\n")),
    ).toEqual([
      { row: 2, code: "CSV_COLUMN_COUNT_MISMATCH" },
      { row: 3, code: "CSV_COLUMN_COUNT_MISMATCH" },
      { row: 5, field: "title", code: "REQUIRED" },
    ]);
  });
});

describe("セル", () => {
  it("全行・全項目の誤りを、行番号と列名を付けてまとめて返す", () => {
    expect(
      readErrors(
        csv(
          { title: "", quantity: "0", endsAt: "2026-07-12" },
          {},
          {
            externalUrls: "http://example.com https://example.com/#a",
            evaluationCriteria: "",
            endsAt: "2026-07-01T00:00:00Z",
            maxExtensions: "101",
          },
          { extensionThresholdSeconds: "60" },
        ),
      ),
    ).toEqual([
      { row: 2, field: "title", code: "REQUIRED" },
      { row: 2, field: "quantity", code: "OUT_OF_RANGE" },
      { row: 2, field: "endsAt", code: "INVALID_FORMAT" },
      { row: 4, field: "externalUrls", code: "INVALID_FORMAT" },
      { row: 4, field: "maxExtensions", code: "OUT_OF_RANGE" },
      { row: 4, field: "pointPackages", code: "REQUIRED" },
      { row: 4, field: "startsAt", code: "INVALID_PERIOD" },
      { row: 5, field: "extensionDurationSeconds", code: "REQUIRED" },
      { row: 5, field: "maxExtensions", code: "REQUIRED" },
    ]);
  });

  it.each([";", ",", "; ", ", ", "|", "、", "\u3000"])(
    "外部参照URLを%jで区切ったら、別のURLとして読まずに拒否する",
    (separator) => {
      const externalUrls = ["https://example.com/1", "https://example.com/2"].join(separator);
      expect(readErrors(csv({ externalUrls }))).toEqual([
        { row: 2, field: "externalUrls", code: "INVALID_FORMAT" },
      ]);
    },
  );

  it("外部参照URLの中に、別のURLを含められる", () => {
    const url = "https://example.com/https://example.org/?next=https://example.net/";
    expect(parseOne({ externalUrls: url }).externalUrls).toEqual([url]);
  });

  it.each(["1.0", "1e3", "+1", " 1", "1 ", "１", "01", "0x1", "1,000"])(
    "整数の列で、%jを書式の誤りとする",
    (quantity) => {
      expect(readErrors(csv({ quantity }))).toEqual([
        { row: 2, field: "quantity", code: "INVALID_FORMAT" },
      ]);
    },
  );

  it.each(["-1", "501", "9007199254740993"])("整数の列で、%jを範囲外とする", (quantity) => {
    expect(readErrors(csv({ quantity }))).toEqual([
      { row: 2, field: "quantity", code: "OUT_OF_RANGE" },
    ]);
  });

  it.each(["1e3", "−1", "+1", " 1", "１", "1,000", "0.00001"])(
    "金額の列で、%jを拒否する",
    (buyNowPrice) => {
      expect(readErrors(csv({ buyNowPrice }))).toEqual([
        { row: 2, field: "buyNowPrice", code: "INVALID_AMOUNT" },
      ]);
    },
  );
});

describe("入札ポイント", () => {
  it("2つの列を合わせて1つだけなら、重みを省ける", () => {
    expect(parseOne({ evaluationCriteria: "x" }).evaluationCriteria).toEqual([
      { evaluationCriterionId: "x", weight: 1 },
    ]);
    expect(parseOne({ pointPackages: "p", evaluationCriteria: "" }).pointPackages).toEqual([
      { pointPackageId: "p", weight: 1 },
    ]);
    expect(readErrors(csv({ pointPackages: "p", evaluationCriteria: "x:1" }))).toEqual([
      { row: 2, field: "pointPackages", code: "INVALID_FORMAT" },
    ]);
  });

  it.each([
    ["x:", "INVALID_FORMAT"],
    [":1", "INVALID_FORMAT"],
    ["x:1:2", "INVALID_FORMAT"],
    ["x:1;", "INVALID_FORMAT"],
    ["x:1; y:1", "INVALID_FORMAT"],
    ["x:1.5;y:a;z", "INVALID_FORMAT"],
    ["x:0;y:0", "OUT_OF_RANGE"],
    ["x:1;x:2", "DUPLICATED"],
  ])("%jを、1つの誤りにまとめて拒否する", (evaluationCriteria, code) => {
    expect(readErrors(csv({ evaluationCriteria }))).toEqual([
      { row: 2, field: "evaluationCriteria", code },
    ]);
  });
});
