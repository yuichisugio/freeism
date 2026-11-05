import { expect, vi } from "vite-plus/test";

import { CountingD1Database } from "../../infrastructure/db/counting-d1-database";

/**
 * 呼び出しを数えるD1を見張り、要求を送ってその要求で作られたPointsのD1の呼び出し回数を返す関数を作る。
 * 認証が使い回すD1は、見張り始めてからそれまでの要求で現れたものとして除く。
 * 見張りは、テストの後に`vi.restoreAllMocks()`で外す。
 */
export function watchPointsD1Calls(): (send: () => Promise<Response>) => Promise<number[]> {
  const prepare = vi.spyOn(CountingD1Database.prototype, "prepare");
  const batch = vi.spyOn(CountingD1Database.prototype, "batch");
  const databasesOf = () =>
    new Set([...prepare.mock.contexts, ...batch.mock.contexts] as CountingD1Database[]);
  return async (send) => {
    const before = databasesOf();
    expect((await send()).status).toBe(200);
    return [...databasesOf()]
      .filter((database) => !before.has(database))
      .map((database) => database.callCount);
  };
}
