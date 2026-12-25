import type { ContributorCount, RepositoryActivity } from "../core/types.ts";
import type { Snapshot } from "./snapshot.ts";

/**
 * 非表示の依頼があった人を除いたスナップショットを作る。
 * 件数はOSSごとの非表示へ足すので、総活動量は変わらない。
 * GitHub名は小文字で照合し、元のスナップショットは変えない。
 * @see ../../../docs/specification/v0.2/main.ja.md 個人情報と非表示の依頼
 * @see ./redact.test.ts
 */
export function redactSnapshot(snapshot: Snapshot, logins: string[]): Snapshot {
  const names = new Set(logins.map((login) => login.toLowerCase()));
  const isListed = ({ login }: { login: string }) => names.has(login.toLowerCase());

  /** 一覧の人の件数を、非表示へ移す。 */
  function redactActivity(activity: RepositoryActivity): RepositoryActivity {
    const hidden = { ...activity.hidden };
    const contributors: ContributorCount[] = [];
    for (const contributor of activity.contributors) {
      if (isListed(contributor)) {
        hidden.commits += contributor.commits;
        hidden.pullRequests += contributor.pullRequests;
        hidden.issues += contributor.issues;
      } else {
        contributors.push(contributor);
      }
    }
    return { ...activity, contributors, hidden };
  }

  return {
    ...snapshot,
    activities: new Map(
      [...snapshot.activities].map(([repository, activity]) => [repository, redactActivity(activity)]),
    ),
    accounts: snapshot.accounts.filter((account) => !isListed(account)),
  };
}
