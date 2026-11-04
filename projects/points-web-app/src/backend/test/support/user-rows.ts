import { env } from "cloudflare:workers";
import { nanoid } from "nanoid";

/**
 * D1へ直接入れる利用者の状態。
 */
export interface UserRowState {
  role?: "user" | "appAdmin";
  banned?: boolean;
  pointsStatus?: "ACTIVE" | "CLOSED";
}

/**
 * ログインせずに、指定した状態の利用者をD1へ入れ、そのIDを返す。
 * 全体管理者の人数や状態の組み合わせを、ログインの手順を繰り返さずに用意するために使う。
 */
export async function insertUser({
  role = "user",
  banned = false,
  pointsStatus = "ACTIVE",
}: UserRowState = {}): Promise<string> {
  const id = nanoid();
  await env.DB.prepare(
    "INSERT INTO user (id, name, email, role, banned, points_status) VALUES (?, '仮ユーザー', ?, ?, ?, ?)",
  )
    .bind(id, `${id}@users.points.invalid`, role, banned ? 1 : 0, pointsStatus)
    .run();
  return id;
}

/**
 * 全員の`appAdmin`を外す。
 * D1はテストファイルごとに分かれるため、同じファイルの各テストを全体管理者のいない状態から始めるときに使う。
 */
export async function removeAllAppAdmins(): Promise<void> {
  await env.DB.prepare("UPDATE user SET role = 'user' WHERE role = 'appAdmin'").run();
}
