import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createPrefixedId } from "./prefixed-id";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.useRealTimers();
});

/**
 * 内部IDの形と、ポイント増減履歴のIDの並び順を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#idと照合キー
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 */
describe("内部ID", () => {
  it("ポイント増減履歴のIDは、`ledger_`付きのUUIDv7で、先頭48ビットを作った時刻のUnixミリ秒にする", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 8, 1, 9, 0, 0, 125) });

    const id = createPrefixedId("ledger");

    const uuid = id.slice("ledger_".length);
    expect(id.startsWith("ledger_")).toBe(true);
    expect(uuid).toMatch(UUID_PATTERN);
    expect(uuid[14]).toBe("7");
    expect(Number.parseInt(uuid.replaceAll("-", "").slice(0, 12), 16)).toBe(Date.now());
  });

  it("同じミリ秒に続けて作ったポイント増減履歴のIDは、辞書順で作った順に増える", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 8, 1, 9, 0, 0, 125) });

    const ids = Array.from({ length: 5_000 }, () => createPrefixedId("ledger"));

    expect(ids.toSorted()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("月別設定のバージョンと訂正の契機のIDも、作った順に辞書順で増えるUUIDv7にする", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 8, 1, 9, 0, 0, 125) });

    for (const prefix of ["mesver", "ctrg"] as const) {
      const ids = Array.from({ length: 3 }, () => createPrefixedId(prefix));

      const uuid = ids[0]!.slice(`${prefix}_`.length);
      expect(ids[0]!.startsWith(`${prefix}_`)).toBe(true);
      expect(uuid).toMatch(UUID_PATTERN);
      expect(uuid[14]).toBe("7");
      expect(ids.toSorted()).toEqual(ids);
    }
  });

  it("順序を持たないIDは、接頭辞付きのUUIDv4のままにする", () => {
    const id = createPrefixedId("req");

    expect(id).toMatch(/^req_/);
    expect(id.slice("req_".length)).toMatch(UUID_PATTERN);
    expect(id[4 + 14]).toBe("4");
  });
});
