import { describe, expect, it } from "vite-plus/test";

import { classifyAuthFailure } from "./auth-failure.ts";

describe("classifyAuthFailure", () => {
  it.each([
    ["access_denied", "denied"],
    ["state_not_found", "interrupted"],
    ["state_mismatch", "interrupted"],
    ["payload_expired", "interrupted"],
    ["provider_mismatch", "interrupted"],
    ["unable_to_get_user_info", "connection"],
    ["account_already_linked_to_different_user", "linkedToOther"],
    ["BANNED_USER", "banned"],
    ["no_code", "failed"],
    ["constructor", "failed"],
    ["__proto__", "failed"],
  ])("%sは、%sとして案内する", (code, kind) => {
    expect(classifyAuthFailure(code)).toBe(kind);
  });
});
