import { describe, expect, it } from "vite-plus/test";

import { resolveRepository } from "./repository-name.ts";

describe("resolveRepository", () => {
  it.each([
    [{ name: "golang.org/x/sys", repositoryUrl: "https://cs.opensource.google/go/x/sys", fullName: null }, "golang/sys"],
    [
      {
        name: "org.apache.commons:commons-lang3",
        repositoryUrl: "https://gitbox.apache.org/repos/asf/commons-lang.git",
        fullName: null,
      },
      "apache/commons-lang",
    ],
    [
      {
        name: "commons-io:commons-io",
        repositoryUrl: "https://gitbox.apache.org/repos/asf/commons-parent.git",
        fullName: null,
      },
      "apache/commons-io",
    ],
    [{ name: "serde", repositoryUrl: "https://github.com/old/serde", fullName: "Serde-RS/Serde" }, "serde-rs/serde"],
    [{ name: "a", repositoryUrl: "https://github.com/Foo/bar.git#main", fullName: null }, "foo/bar"],
    [{ name: "b", repositoryUrl: "https://gitlab.com/foo/bar", fullName: null }, null],
    [{ name: "c", repositoryUrl: null, fullName: null }, null],
    [{ name: "c", repositoryUrl: "https://gitlab.com/foo/bar", fullName: "foo/bar" }, null],
    [{ name: "d", repositoryUrl: null, fullName: "foo/bar" }, null],
  ])("%o を対応付ける", (input, expected) => expect(resolveRepository(input)).toBe(expected));
});
