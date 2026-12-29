import { describe, expect, it } from "vite-plus/test";

import { FREEISM_SITES } from "./sites";

describe("FREEISM_SITES", () => {
  it("exposes the five independent Freeism destinations over HTTPS", () => {
    expect(FREEISM_SITES.map(({ url }) => url)).toEqual([
      "https://docs.freeism.app/",
      "https://contrib.freeism.app/",
      "https://points.freeism.app/",
      "https://markets.freeism.app/",
      "https://accounts.freeism.app/",
    ]);
  });

  it("describes each destination with its public responsibility", () => {
    expect(
      FREEISM_SITES.map(({ label, responsibility }) => ({ label, responsibility })),
    ).toEqual([
      {
        label: "ドキュメント",
        responsibility: "無料主義v3の日英仕様書、ノート、全文検索。",
      },
      {
        label: "find-contrib",
        responsibility: "OSSへの貢献の発見と、貢献度の算出。",
      },
      {
        label: "Points",
        responsibility: "評価軸、ポイント付与、残高管理。",
      },
      {
        label: "Markets",
        responsibility: "商材情報を含むAuction。",
      },
      {
        label: "Accounts",
        responsibility: "外部アカウントの統合、所有権証明、公開先ごとの情報提供。",
      },
    ]);
  });
});
