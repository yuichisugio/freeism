import { writeFile } from "node:fs/promises";

import { collectLicenses } from "./collect-licenses.ts";

/** OSSライセンスの画面の一覧を、`src/frontend/content/licenses.json`へ出力する。 */
await writeFile(
  "src/frontend/content/licenses.json",
  `${JSON.stringify(await collectLicenses(), null, 2)}\n`,
);
