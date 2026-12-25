import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { toRetryAt } from "./retry-after.ts";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T00:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([
  ["秒数", "90", new Date("2026-12-24T00:01:30Z")],
  ["HTTP日時", "Fri, 25 Dec 2026 12:34:56 GMT", new Date("2026-12-25T12:34:56Z")],
  ["ヘッダーなし", undefined, undefined],
  ["読み取れない値", "soon", undefined],
  ["表せない秒数", "9".repeat(20), undefined],
])("%sの`Retry-After`を、次に試してよい時刻へ変える", (_, retryAfter, expected) => {
  expect(toRetryAt(retryAfter)).toEqual(expected);
});
