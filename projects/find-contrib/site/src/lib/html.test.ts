import { expect, it } from "vite-plus/test";

import { html } from "./html.ts";

it("埋め込んだ文字はHTMLとして扱わず、htmlで組み立てたものはそのまま出す", () => {
  const text = '<img src=x onerror="alert(1)">';
  expect(String(html`<b>${text}</b>${html`<i>a</i>`}`)).toBe(
    "<b>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</b><i>a</i>",
  );
});
