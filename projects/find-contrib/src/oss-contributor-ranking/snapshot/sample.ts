import { activity, pkg } from "../core/testing.ts";
import type { Snapshot } from "./snapshot.ts";

/**
 * 仕様の計算例のXとYを含む、小さな入力スナップショット。
 * @see ../../../docs/specification/v0.2/main.ja.md 計算例
 */
export const sampleSnapshot: Snapshot = {
  manifest: {
    id: "2027-01-15",
    goSeed: 1,
    goModules: [{ path: "github.com/o/module", version: "v1.0.0" }],
    failures: [],
    hiddenListApplied: true,
  },
  packages: [
    pkg({ language: "php", name: "o/x", repository: "o/x", directDependents: 10_000 }),
    pkg({ language: "php", name: "o/y", repository: "o/y", directDependents: 2_500 }),
  ],
  activities: new Map([
    [
      "o/x",
      {
        ...activity("o/x", {}),
        contributors: [
          { login: "A", commits: 8, pullRequests: 1, issues: 2 },
          { login: "B", commits: 6, pullRequests: 0, issues: 0 },
          { login: "release-bot", commits: 3, pullRequests: 0, issues: 0 },
        ],
      },
    ],
    ["o/y", activity("o/y", { B: 81 })],
  ]),
  goUsage: { "github.com/o/module": { direct: 3, indirect: 1 } },
  accounts: [{ login: "release-bot", id: 1, verdict: "automation", reason: "名前と自己紹介が空" }],
};
