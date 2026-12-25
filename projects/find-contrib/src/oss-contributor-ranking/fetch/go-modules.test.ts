import { describe, expect, it } from "vite-plus/test";

import { sampleGoModules } from "./go-modules.ts";
import { fakeClient } from "./testing.ts";

const until = new Date("2026-12-25T00:00:00Z");

/** 一覧の1ページを作る。 */
const indexPage = (modules: [path: string, version: string][]) =>
  modules.map(([Path, Version]) => `${JSON.stringify({ Path, Version, Timestamp: "" })}\n`).join("");

/** 時刻ごとに違うモジュールを1件返す。 */
const moduleAt = (url: URL) =>
  indexPage([[`example.com/o/m${Date.parse(url.searchParams.get("since")!)}`, "v1.0.0"]]);

describe("sampleGoModules", () => {
  it("同じ種からは、同じ時刻でモジュールを引く", async () => {
    const sample = async (seed: number) => {
      const { client, urls } = fakeClient((url) => (url.host === "index.golang.org" ? moduleAt(url) : "module m"));
      const { modules } = await sampleGoModules(client, { seed, until, count: 15 });
      return { urls, modules };
    };
    const first = await sample(1);

    expect(await sample(1)).toEqual(first);
    expect((await sample(2)).urls).not.toEqual(first.urls);
    expect(first.modules.length).toBeGreaterThanOrEqual(15);
    for (const url of first.urls.filter((u) => u.startsWith("https://index.golang.org/"))) {
      const params = new URL(url).searchParams;
      expect(params.get("limit")).toBe("60");
      expect(Date.parse(params.get("since")!)).toBeGreaterThanOrEqual(Date.parse("2022-06-01T00:00:00Z"));
      expect(Date.parse(params.get("since")!)).toBeLessThan(until.getTime());
    }
  });

  it("応答の届いた順によらず、時刻の順にモジュールを選ぶ", async () => {
    const sample = async (delay: (index: number) => number) => {
      let index = 0;
      const { client } = fakeClient(async (url) => {
        if (url.host !== "index.golang.org") return "module m";
        const page = index++;
        await new Promise((resolve) => setTimeout(resolve, delay(page)));
        // どのページも同じモジュールの別の版を返すので、最初のページの版だけが残る。
        return indexPage([
          ["example.com/o/shared", `v1.0.${page}`],
          [`example.com/o/m${page}`, "v1.0.0"],
        ]);
      });
      return (await sampleGoModules(client, { seed: 1, until, count: 5 })).modules;
    };

    const modules = await sample((page) => page);

    expect(await sample((page) => 10 - page)).toEqual(modules);
    expect(modules[0]).toEqual({ path: "example.com/o/shared", version: "v1.0.0" });
  });

  it("先頭3区切りの重複を除き、go.modが配布されないものを外して、直接と間接を数える", async () => {
    const page = indexPage([
      ["github.com/Azure/sdk/a", "v1.0.0-RC1"],
      ["github.com/Azure/sdk/b", "v1.0.0"],
      ["github.com/o/gone", "v1.0.0"],
      ["github.com/o/malicious", "v1.0.0"],
      ["github.com/o/n", "v2.0.0+incompatible"],
    ]);
    const goMods: Record<string, unknown> = {
      // 悪意があると判定されたモジュールは、403で配布を拒まれる。
      "/github.com/o/malicious/@v/v1.0.0.mod": new Response("SECURITY ERROR", { status: 403 }),
      "/github.com/!azure/sdk/a/@v/v1.0.0-!r!c1.mod":
        "require (\n\texample.com/x v1.0.0\n\texample.com/y v1.0.0 // indirect\n)",
      "/github.com/o/n/@v/v2.0.0+incompatible.mod": "require example.com/x v1.0.0 // indirect",
    };
    const { client } = fakeClient((url) => (url.host === "index.golang.org" ? page : goMods[url.pathname]));

    expect(await sampleGoModules(client, { seed: 1, until, count: 2 })).toEqual({
      modules: [
        { path: "github.com/Azure/sdk/a", version: "v1.0.0-RC1" },
        { path: "github.com/o/n", version: "v2.0.0+incompatible" },
      ],
      usage: { "example.com/x": { direct: 1, indirect: 1 }, "example.com/y": { direct: 0, indirect: 1 } },
      missing: 2,
    });
  });

  it("新しいモジュールのgo.modを1件も読めなければ、集め続けずに投げる", async () => {
    const { client } = fakeClient((url) => {
      if (url.host === "index.golang.org") return moduleAt(url);
      return new Response("SECURITY ERROR", { status: 403 });
    });

    await expect(sampleGoModules(client, { seed: 1, until, count: 1 })).rejects.toThrow(
      "go.modを1件も読めませんでした",
    );
  });

  it("通信の失敗は、go.modがないとみなさずに投げる", async () => {
    const { client } = fakeClient((url) =>
      url.host === "index.golang.org" ? moduleAt(url) : new Response("", { status: 500 }),
    );

    await expect(sampleGoModules(client, { seed: 1, until, count: 1 })).rejects.toThrow("状態コード 500");
  });
});
