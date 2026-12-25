import { describe, expect, it } from "vite-plus/test";

import type { UserResult } from "./data.ts";
import { findUser, normalizeLogin, shardOf } from "./user-shard.ts";

describe("shardOf", () => {
  it.each([
    ["dtolnay", "b34"],
    ["sebastianbergmann", "56c"],
    ["DTolnay", "b34"],
    ["@dtolnay", "b34"],
    ["https://github.com/DTolnay?tab=repositories", "b34"],
  ])("%s の分割番号", async (login, shard) => {
    expect(await shardOf(login)).toBe(shard);
  });
});

describe("normalizeLogin", () => {
  it.each([
    "dtolnay",
    " DTolnay ",
    "@dtolnay",
    "https://github.com/dtolnay/",
    "http://www.github.com/DTolnay",
    "github.com/dtolnay",
    "www.github.com/dtolnay/",
    "https://github.com/dtolnay?tab=repositories",
    "https://github.com/dtolnay/#readme",
  ])("%s を同じ名前にそろえる", (input) => {
    expect(normalizeLogin(input)).toBe("dtolnay");
  });
});

describe("findUser", () => {
  const user: UserResult = { login: "Constructor", points: 1, rank: 1, byLanguage: {}, contributions: [] };

  it("表記の違う入力で、本人の結果を引く", () => {
    expect(findUser({ constructor: user }, " @CONSTRUCTOR ")).toEqual(user);
  });

  it.each(["constructor", "toString", "__proto__", "nobody"])("いない %s は、見つからないとする", (login) => {
    expect(findUser({}, login)).toBeNull();
  });
});
