import { compareText, type Candidate } from "./candidates.ts";
import { languageBudgets, type Formula } from "./formula.ts";
import type { ContributorCount, Language, RepositoryActivity } from "./types.ts";

/**
 * 1つのOSSの点。
 * unassignedとhiddenは、誰にも配らない分を点で表す。
 */
export type OssScore = Candidate & {
  activity: number;
  weight: number;
  points: number;
  unassigned: number;
  hidden: number;
};

/** 1人が1つのOSSから得た点と、その内訳。 */
export type Contribution = {
  language: Language;
  repository: string;
  commits: number;
  pullRequests: number;
  issues: number;
  share: number;
  points: number;
};

/** 1人の全言語と言語別の点と順位。 */
export type PersonScore = {
  login: string;
  points: number;
  rank: number;
  byLanguage: Partial<Record<Language, { points: number; rank: number }>>;
  contributions: Contribution[];
};

/** 計算の結果。 */
export type Scores = {
  oss: OssScore[];
  people: PersonScore[];
  unassigned: number;
  hidden: number;
  automation: { login: string; activity: number }[];
};

/** 同点の判定に使うため、点を小数6桁に丸める。 */
function roundPoints(points: number): number {
  return Math.round(points * 1e6);
}

/** 丸めた点の多い順、同点は小文字のGitHub名の順に並べる。 */
function comparePeople(a: { login: string; points: number }, b: { login: string; points: number }): number {
  return (
    roundPoints(b.points) - roundPoints(a.points) || compareText(a.login.toLowerCase(), b.login.toLowerCase())
  );
}

/**
 * 点の順に並べた配列に順位を付ける。
 * 丸めた点が同じなら同じ順位にし、次の順位を飛ばす。
 * @see ../../../docs/specification/v0.2/main.ja.md 計算式
 * @see ./score.test.ts
 */
export function assignRanks<T extends { points: number }>(sorted: T[]): (T & { rank: number })[] {
  const ranked: (T & { rank: number })[] = [];
  for (const [index, item] of sorted.entries()) {
    const previous = ranked[index - 1];
    const tied = previous && roundPoints(previous.points) === roundPoints(item.points);
    ranked.push({ ...item, rank: tied ? previous.rank : index + 1 });
  }

  return ranked;
}

// --------------------------------------------------
// 活動量の集計
// --------------------------------------------------

/** 活動の件数に重みを掛けて、活動量にする。 */
function activityOf(
  { commits, pullRequests, issues }: Omit<ContributorCount, "login">,
  { weights }: Formula,
): number {
  return commits * weights.commit + pullRequests * weights.pullRequest + issues * weights.issue;
}

/**
 * 1つのOSSの活動を、人、未割当、非表示、自動化アカウントに分ける。
 * 人はGitHub名の小文字をキーにして、表記違いを合算する。
 * @see ../../../docs/specification/v0.2/main.ja.md 貢献者の集計
 */
function tallyRepository(
  data: RepositoryActivity,
  isAutomation: (login: string) => boolean,
  formula: Formula,
) {
  const people = new Map<string, ContributorCount>();
  const automation: { login: string; activity: number }[] = [];
  let unassigned = data.anonymousCommits * formula.weights.commit;

  // 入力の順によらず同じ表記が選ばれるように、小文字、元の表記の順に並べる。
  const contributors = data.contributors.toSorted(
    (a, b) => compareText(a.login.toLowerCase(), b.login.toLowerCase()) || compareText(a.login, b.login),
  );
  for (const contributor of contributors) {
    const amount = activityOf(contributor, formula);
    if (amount === 0) continue;

    const name = contributor.login.toLowerCase();
    if (formula.accounts.unassignedLogins.includes(name)) {
      unassigned += amount;
    } else if (isAutomation(contributor.login)) {
      automation.push({ login: contributor.login, activity: amount });
    } else {
      const person = people.get(name);
      if (person) {
        person.commits += contributor.commits;
        person.pullRequests += contributor.pullRequests;
        person.issues += contributor.issues;
      } else {
        people.set(name, { ...contributor });
      }
    }
  }

  const hidden = activityOf(data.hidden, formula);
  const activity = [...people.values()].reduce(
    (sum, person) => sum + activityOf(person, formula),
    unassigned + hidden,
  );

  return { people, automation, unassigned, hidden, activity };
}

// --------------------------------------------------
// 点と順位
// --------------------------------------------------

/**
 * 対象のOSSと活動の件数から、OSSの点と、個人の点と順位を求める。
 * 対象のすべてに貢献者データがあることを前提にする。
 * @see ../../../docs/specification/v0.2/main.ja.md 計算式
 * @see ./score.test.ts
 */
export function scoreContributions({
  targets,
  activities,
  isAutomation,
  formula,
}: {
  targets: Candidate[];
  activities: Map<string, RepositoryActivity>;
  isAutomation: (login: string) => boolean;
  formula: Formula;
}): Scores {
  const budgets = languageBudgets(formula);
  const oss: OssScore[] = [];
  // 以下のMapのキーは、小文字のGitHub名。
  const logins = new Map<string, string>();
  const contributionsByPerson = new Map<string, Contribution[]>();
  const automationByAccount = new Map<string, number>();
  const countedRepositories = new Set<string>();

  /** GitHub名のキーを返し、全OSSを通して最初に現れた表記を覚える。 */
  const registerLogin = (login: string) => {
    const name = login.toLowerCase();
    if (!logins.has(name)) logins.set(name, login);
    return name;
  };

  // 足し算の順で結果が変わらないように、言語、リポジトリ名の順に計算する。
  for (const { id } of formula.languages) {
    const repositories = targets
      .filter(({ language }) => language === id)
      .sort((a, b) => compareText(a.repository, b.repository))
      .map((target) => {
        const tally = tallyRepository(activities.get(target.repository)!, isAutomation, formula);
        const weight =
          target.directDependents ** formula.exponents.directDependents *
          tally.activity ** formula.exponents.activity;
        return { target, tally, weight };
      });
    const totalWeight = repositories.reduce((sum, { weight }) => sum + weight, 0);

    const scored = repositories.map(({ target, tally, weight }) => {
      const points = weight > 0 ? (budgets.get(id)! * weight) / totalWeight : 0;
      /** OSSの点のうち、指定した活動量の分。 */
      const pointsFor = (amount: number) => (amount > 0 ? (points * amount) / tally.activity : 0);

      for (const person of tally.people.values()) {
        const name = registerLogin(person.login);
        const amount = activityOf(person, formula);
        const contributions = contributionsByPerson.get(name) ?? [];
        contributions.push({
          language: id,
          repository: target.repository,
          commits: person.commits,
          pullRequests: person.pullRequests,
          issues: person.issues,
          share: amount / tally.activity,
          points: pointsFor(amount),
        });
        contributionsByPerson.set(name, contributions);
      }

      // 複数の言語の対象になるリポジトリは、自動化アカウントの活動を1回だけ数える。
      if (!countedRepositories.has(target.repository)) {
        countedRepositories.add(target.repository);
        for (const { login, activity } of tally.automation) {
          const name = registerLogin(login);
          automationByAccount.set(name, (automationByAccount.get(name) ?? 0) + activity);
        }
      }

      return {
        ...target,
        activity: tally.activity,
        weight,
        points,
        unassigned: pointsFor(tally.unassigned),
        hidden: pointsFor(tally.hidden),
      };
    });
    oss.push(...scored.sort((a, b) => b.points - a.points));
  }

  // --------------------------------------------------
  // 全体と言語別の順位
  // --------------------------------------------------

  const people = assignRanks(
    [...contributionsByPerson]
      .map(([name, contributions]) => {
        const byLanguage: PersonScore["byLanguage"] = {};
        let total = 0;
        for (const { language, points } of contributions) {
          const entry = (byLanguage[language] ??= { points: 0, rank: 0 });
          entry.points += points;
          total += points;
        }
        // 言語、リポジトリ名の順に積んであるので、同点はその順に残る。
        contributions.sort((a, b) => b.points - a.points);

        return { login: logins.get(name)!, points: total, byLanguage, contributions };
      })
      .sort(comparePeople),
  );

  for (const { id } of formula.languages) {
    const entries = people
      .flatMap(({ login, byLanguage }) => {
        const entry = byLanguage[id];
        return entry ? [{ login, points: entry.points, entry }] : [];
      })
      .sort(comparePeople);
    for (const { entry, rank } of assignRanks(entries)) entry.rank = rank;
  }

  return {
    oss,
    people,
    unassigned: oss.reduce((sum, { unassigned }) => sum + unassigned, 0),
    hidden: oss.reduce((sum, { hidden }) => sum + hidden, 0),
    automation: [...automationByAccount]
      .sort(([a, x], [b, y]) => y - x || compareText(a, b))
      .map(([name, activity]) => ({ login: logins.get(name)!, activity })),
  };
}
