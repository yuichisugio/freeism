import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vite-plus/test";

import { server } from "./msw-server";

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

// Vitestのglobalsを使わないため、Testing Libraryの自動の片付けの代わりに各テストの後で片付ける。
// `localStorage`の置き換えと`fetch()`の監視は、保存した値を消す前に戻す。
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  document.documentElement.removeAttribute("lang");
  document.documentElement.removeAttribute("class");
  document.documentElement.removeAttribute("data-theme");
});

afterAll(() => {
  server.close();
});
