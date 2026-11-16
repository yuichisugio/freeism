import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import type { UserProfile } from "../../../shared/contracts/user-profile";
import {
  bodyOf,
  mockApi,
  problemResponse,
  spyApiCredentials,
} from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";
import { ownProfileFactory } from "../../test/support/settings-factories";

/**
 * 本人のプロフィールの取得に`profile`を返し、設定の保存の本文を記録する。
 * 保存は送った全体の公開設定と基本情報を反映し、その後の取得も保存した内容を返す。
 * `holdSave`を渡すと、そのPromiseが解決するまで保存の応答を返さない。
 */
function mockOwnProfile(
  profile: UserProfile = ownProfileFactory.build(),
  { holdSave }: { holdSave?: Promise<void> } = {},
) {
  const patches: Record<string, unknown>[] = [];
  let current = profile;
  mockApi("/users/user_1", async (body, request) => {
    if (request.method !== "PATCH") return HttpResponse.json(bodyOf(current));
    patches.push(body);
    await holdSave;
    current = {
      ...current,
      isPublic: body.isPublic as boolean,
      basicInfo: body.basicInfo as UserProfile["basicInfo"],
    };
    return HttpResponse.json(bodyOf(current));
  });
  return patches;
}

/**
 * 本人のプロフィールと公開設定の画面の、表示・入力の検証・送る本文・未保存の確認を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 * @see ./index.tsx
 */
describe("本人のプロフィールの設定", () => {
  it("未ログインでは、ログインを案内する", async () => {
    renderRoute("/settings");

    expect(await screen.findByText("この画面を使うには、ログインしてください。")).toBeTruthy();
  });

  it("本人の取得の値を入力欄に入れ、プロフィールのURLと公開プロフィールへの導線を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    const credentialsOf = spyApiCredentials();
    renderRoute("/settings");

    expect(((await screen.findByLabelText("表示名")) as HTMLInputElement).value).toBe("山田");
    expect(credentialsOf("/users/user_1")).toEqual(["same-origin"]);
    expect(screen.getByText("http://localhost:3000/user-profile/user_1")).toBeTruthy();
    expect(screen.getByRole("link", { name: "公開プロフィールを確認" }).getAttribute("href")).toBe(
      "/user-profile/user_1",
    );
    expect(screen.getByText(/プロフィールは非公開です。/)).toBeTruthy();
    expect(screen.getByRole("tab", { name: "プロフィール", selected: true })).toBeTruthy();
  });

  it("初回登録の後は、設定の案内を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    renderRoute("/settings?welcome=1");

    expect(await screen.findByText("登録が完了しました")).toBeTruthy();
  });

  it("表示名が空なら、送らずに入力の誤りを示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const patches = mockOwnProfile();
    renderRoute("/settings");

    await user.clear(await screen.findByLabelText("表示名"));
    await user.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("入力してください。")).toBeTruthy();
    expect(patches).toEqual([]);
  });

  it("説明が500文字を超えたら、文字数の誤りを示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    renderRoute("/settings");

    await user.click(await screen.findByLabelText("説明"));
    await user.paste("あ".repeat(501));
    await user.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("文字数が上限を超えています。短くしてください。")).toBeTruthy();
  });

  it("基本情報と区画の公開設定を、取得と同じ入れ子の形で送り、送信中は保存を押せない", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    // 送信中の状態を確かめ終えるまで、保存の応答を返さない。
    const save = Promise.withResolvers<void>();
    const patches = mockOwnProfile(undefined, { holdSave: save.promise });
    renderRoute("/settings");

    const name = await screen.findByLabelText("表示名");
    await user.clear(name);
    await user.type(name, "山田 太郎");
    await user.click(screen.getByRole("switch", { name: "プロフィールを公開する" }));
    await user.click(screen.getByRole("switch", { name: "履歴を公開する" }));
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect((screen.getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(
        true,
      ),
    );
    save.resolve();
    expect(await screen.findByText("保存しました。")).toBeTruthy();
    expect(patches).toEqual([
      {
        isPublic: true,
        basicInfo: { isPublic: false, name: "山田 太郎", description: "" },
        points: { isPublic: false },
        pointPackages: { isPublic: false },
        connections: { isPublic: false },
        history: { isPublic: true },
      },
    ]);
    expect(screen.getByText(/公開プロフィールには、保存した公開内容が表示されます。/)).toBeTruthy();
  });

  it("保存した後は、ほかの設定の画面へ確認なしで移る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    mockApi("/users/user_1/history", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/settings");

    await user.type(await screen.findByLabelText("表示名"), "2");
    await user.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("保存しました。");
    await user.click(screen.getByRole("tab", { name: "ポイントと履歴" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/points"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("設定のタブは、矢印キーではフォーカスだけを移し、Enterで選んだ画面へ移る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    mockApi("/users/user_1/history", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/settings");

    await screen.findByLabelText("表示名");
    act(() => screen.getByRole("tab", { name: "プロフィール" }).focus());
    await user.keyboard("{ArrowRight}");
    await delay(50);

    expect(router.state.location.pathname).toBe("/settings");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "ポイントと履歴" }));
    await user.keyboard("{Enter}");

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/points"));
  });

  it("設定のタブは、表示したときに選んでいるタブを帯の見える位置までスクロールする", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    renderRoute("/settings");

    const selected = await screen.findByRole("tab", { name: "プロフィール", selected: true });

    expect(scrollIntoView.mock.contexts).toContain(selected);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "center" });
  });

  it("保存していない入力があれば、移る前に破棄を確認し、破棄すると移る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockOwnProfile();
    mockApi("/users/user_1/history", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/settings");

    await user.type(await screen.findByLabelText("表示名"), "2");
    await user.click(screen.getByRole("tab", { name: "ポイントと履歴" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(router.state.location.pathname).toBe("/settings");
    await user.click(within(dialog).getByRole("button", { name: "破棄して続ける" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/points"));
  });

  it("保存の入力エラーは、項目の見出しとコードの説明で示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", (_body, request) =>
      request.method === "PATCH"
        ? problemResponse(422, {
            code: "VALIDATION_FAILED",
            errors: [{ field: "basicInfo.name", code: "MAX_CODE_POINTS", message: "Too long." }],
          })
        : HttpResponse.json(bodyOf(ownProfileFactory.build())),
    );
    renderRoute("/settings");

    await user.type(await screen.findByLabelText("表示名"), "2");
    await user.click(screen.getByRole("button", { name: "保存" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "表示名: 文字数が上限を超えています。短くしてください。",
    );
  });
});
