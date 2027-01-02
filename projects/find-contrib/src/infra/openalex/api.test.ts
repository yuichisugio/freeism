/** @see ./api.ts */
import { describe, expect, it } from "vite-plus/test";

import { readManifest, readWorks } from "./api.ts";
import { fakeSnapshot } from "./testing.ts";
import { HIGH, type Ids } from "./works.ts";

const numbers = ({ low, high }: Ids) => [...low].map((value, i) => high[i]! * HIGH + value);

describe("readManifest", () => {
  it("文献のあるファイルだけを、日付と一緒に返す", async () => {
    const { client } = fakeSnapshot(["updated_date=2026-08-26/part_0017"]);

    expect(await readManifest(client)).toEqual({
      date: "2026-10-14",
      files: [
        {
          name: "updated_date=2026-08-26_part_0017",
          url: "https://openalex.s3.amazonaws.com/data/parquet/works/updated_date=2026-08-26/part_0017.parquet",
          size: expect.any(Number),
        },
      ],
    });
  });
});

describe("readWorks", () => {
  it("撤回、付属物、目録の外、年のないものを捨て、文献と引用を読む", async () => {
    const { client } = fakeSnapshot(["a"]);
    const { files } = await readManifest(client);
    const works = await readWorks(client, files[0]!);

    expect(numbers(works.ids)).toEqual([11, 12, 7_000_000_001, 18]);
    expect([...works.years]).toEqual([2010, 2015, 2018, 2020]);
    expect([...works.types].map((type) => works.typeNames[type])).toEqual([
      "article",
      "review",
      "dissertation",
      "article",
    ]);
    expect([...works.subfields]).toEqual([2210, 1702, 0, 2003]);
    expect([...works.referenceCounts]).toEqual([0, 2, 0, 3]);
    expect(numbers(works.references)).toEqual([11, 7_000_000_001, 12, 11, 18]);
    // IDのない著者と、範囲の外のIDの著者は、順番を数えるために0で残す。
    expect([...works.authorCounts]).toEqual([1, 3, 0, 2]);
    expect([...works.authors]).toEqual([1, 2, 0, 1, 0, 4]);
  });
});
