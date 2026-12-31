/**
 * 共通の採点と評価のテストで使う、貢献の見本。
 */
import type { Contribution } from "./contribution.ts";

/** Zennの記事1件を作り、changesの項目を置き換える。 */
export function contribution(changes: Partial<Contribution> = {}): Contribution {
  return {
    kind: "article",
    service: "zenn",
    target: null,
    user: "alice_z",
    userId: null,
    userUrl: "https://zenn.dev/alice_z",
    github: "alice",
    url: "https://zenn.dev/alice_z/articles/0123456789abcd",
    date: "2026-11-03T01:23:45Z",
    count: 10,
    max: 100,
    degree: 0.5,
    points: 50,
    ...changes,
  };
}
