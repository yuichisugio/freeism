import {
  type AuctionViolation,
  calculatePointTerms,
  type PointTerms,
} from "../domain/auction-terms.ts";
import type { PointPackageComponent } from "../domain/point-package-components.ts";
import { toUseCaseError } from "./points-data.ts";
import type { PointsConnectionRepository } from "./ports/points-connection-repository.ts";
import type {
  PointsCalculationComponent,
  PointsGateway,
  PointsItemKey,
  PointsItemLookup,
} from "./ports/points-gateway.ts";
import type { PointsProvider } from "./ports/points-provider.ts";

/**
 * 1回の要求で使える、名義とパッケージ・評価軸の組の数の上限。
 * Workers Freeの1回の実行の上限は、外部への要求が50回、D1のクエリが1,000回である。
 * 外部への要求は、名義ごとに接続先の情報の取得1回とトークンの更新1〜3回、組ごとに詳細の取得1回である。
 * Access Tokenが拒否されると、詳細の取得を組ごとに1回ずつやり直す。
 * 名義が2つまでなら、更新と取得のやり直しがすべて重なっても48回に収まる。
 * D1のクエリは、名義ごとに最大4回と、本人の確認・冪等性の照合・確定の約5回である。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export const MAX_POINTS_ITEMS = 20;

/** 出品者が選んだ、Points名義と入札ポイント。 */
export interface PointSelection {
  pointsConnectionId: string;
  pointPackages: readonly { pointPackageId: string; weight: number }[];
  evaluationCriteria: readonly { evaluationCriterionId: string; weight: number }[];
}

/** 出品者の選択から求めた、オークションに保存する条件。 */
export interface ResolvedPointTerms {
  providerId: string;
  /** 公開パッケージの名前。 */
  packageNames: string[];
  terms: PointTerms;
}

interface PointTermsResolution {
  /** 組の数が上限を超えたか、`violations`があれば`null`とする。 */
  resolved: ResolvedPointTerms | null;
  violations: AuctionViolation[];
}

export interface PointTermsDependencies {
  pointsConnections: PointsConnectionRepository;
  pointsProviders: readonly PointsProvider[];
  pointsGateway: PointsGateway;
}

/**
 * 出品者が選んだ名義で、パッケージと評価軸の現在の詳細をPointsから取得し、計算条件を求める。
 * 同じ名義の同じパッケージ・評価軸は、1回だけ取得する。
 * 組の数が上限を超えたら、取得せずに`hasTooManyItems`を返す。
 * 取得できなければ、業務の失敗にする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目の更新
 */
export async function resolvePointTerms(
  { pointsConnections, pointsProviders, pointsGateway }: PointTermsDependencies,
  { userId, selections }: { userId: string; selections: readonly PointSelection[] },
): Promise<{ hasTooManyItems: boolean; resolutions: PointTermsResolution[] }> {
  const connections = new Map(
    (await pointsConnections.listByUser(userId)).map((connection) => [connection.id, connection]),
  );
  const requests = groupByConnection(selections);
  const hasTooManyItems =
    [...requests.values()].reduce((total, keys) => total + keys.size, 0) > MAX_POINTS_ITEMS;

  // 名義の誤りか、取得した詳細を、名義ごとに求める。
  const sources = new Map<string, ConnectionSource>();
  for (const pointsConnectionId of requests.keys()) {
    const connection = connections.get(pointsConnectionId);
    const provider = pointsProviders.find(
      ({ providerId }) => providerId === connection?.providerId,
    );
    if (!connection?.isActive) {
      sources.set(pointsConnectionId, { rejection: "POINTS_LINK_REQUIRED" });
    } else if (!provider?.acceptsNewAuctions) {
      sources.set(pointsConnectionId, { rejection: "POINTS_PROVIDER_UNAVAILABLE" });
    } else {
      sources.set(pointsConnectionId, { providerId: provider.providerId, lookups: new Map() });
    }
  }
  if (!hasTooManyItems) await fetchItems(pointsGateway, requests, sources);

  return {
    hasTooManyItems,
    resolutions: selections.map((selection) => {
      const source = sources.get(selection.pointsConnectionId)!;
      if ("rejection" in source) {
        return {
          resolved: null,
          violations: [{ path: ["pointsConnectionId"], code: source.rejection }],
        };
      }
      return hasTooManyItems
        ? { resolved: null, violations: [] }
        : resolveSelection(selection, source);
    }),
  };
}

// --------------------------------------------------

/** 1つの名義で取得した詳細か、その名義を使えない理由。 */
type ConnectionSource =
  | { providerId: string; lookups: Map<string, PointsItemLookup> }
  | { rejection: "POINTS_LINK_REQUIRED" | "POINTS_PROVIDER_UNAVAILABLE" };

interface SelectedItem extends PointsItemKey {
  weight: number;
  /** 要求の中の、この項目の位置。 */
  path: readonly (string | number)[];
  idField: "pointPackageId" | "evaluationCriterionId";
}

/** パッケージ、評価軸の順に、選んだ項目を並べる。 */
function listSelectedItems({ pointPackages, evaluationCriteria }: PointSelection): SelectedItem[] {
  return [
    ...pointPackages.map(({ pointPackageId: id, weight }, index) => ({
      type: "POINT_PACKAGE" as const,
      id,
      weight,
      path: ["pointPackages", index],
      idField: "pointPackageId" as const,
    })),
    ...evaluationCriteria.map(({ evaluationCriterionId: id, weight }, index) => ({
      type: "EVALUATION_CRITERION" as const,
      id,
      weight,
      path: ["evaluationCriteria", index],
      idField: "evaluationCriterionId" as const,
    })),
  ];
}

function toItemKey({ type, id }: PointsItemKey): string {
  return `${type}:${id}`;
}

/** 名義ごとに、取得するパッケージと評価軸を重複なくまとめる。 */
function groupByConnection(selections: readonly PointSelection[]) {
  const requests = new Map<string, Map<string, PointsItemKey>>();
  for (const selection of selections) {
    const keys = requests.get(selection.pointsConnectionId) ?? new Map<string, PointsItemKey>();
    for (const { type, id } of listSelectedItems(selection)) {
      keys.set(toItemKey({ type, id }), { type, id });
    }
    requests.set(selection.pointsConnectionId, keys);
  }
  return requests;
}

/**
 * 使える名義の詳細を並列に取得し、`sources`へ入れる。
 * 1つの名義の失敗は値で受け取り、ほかの名義のトークンの更新が途中で止まらないように、全件の完了を待つ。
 */
async function fetchItems(
  pointsGateway: PointsGateway,
  requests: Map<string, Map<string, PointsItemKey>>,
  sources: Map<string, ConnectionSource>,
) {
  const fetched = await Promise.all(
    [...requests].flatMap(([pointsConnectionId, keys]) => {
      const source = sources.get(pointsConnectionId)!;
      if ("rejection" in source) return [];
      return pointsGateway
        .getItems(pointsConnectionId, [...keys.values()])
        .then((result) => ({ pointsConnectionId, keys: [...keys.keys()], source, result }));
    }),
  );
  for (const { pointsConnectionId, keys, source, result } of fetched) {
    if (result.outcome === "UNAVAILABLE") throw toUseCaseError(result);
    if (result.outcome === "LINK_REQUIRED") {
      sources.set(pointsConnectionId, { rejection: "POINTS_LINK_REQUIRED" });
    } else {
      result.data.forEach((lookup, index) => source.lookups.set(keys[index]!, lookup));
    }
  }
}

/** 取得した詳細から、1件の出品の計算条件か、パッケージと評価軸の誤りを求める。 */
function resolveSelection(
  selection: PointSelection,
  { providerId, lookups }: Extract<ConnectionSource, { providerId: string }>,
): PointTermsResolution {
  const items = listSelectedItems(selection).map((item) => ({
    ...item,
    lookup: lookups.get(toItemKey(item))!,
  }));
  const violations = items.flatMap(({ path, idField, lookup }): AuctionViolation[] => {
    const code = findItemViolation(lookup);
    return code ? [{ path: [...path, idField], code }] : [];
  });
  if (violations.length > 0) return { resolved: null, violations };

  const found = items.flatMap(({ type, weight, lookup }) =>
    lookup.outcome === "SUCCEEDED" ? [{ type, weight, detail: lookup.data }] : [],
  );
  const terms = calculatePointTerms(
    found.map(({ weight, detail }) => ({
      weight,
      components: detail.calculation.map(toComponent),
    })),
  );
  if (!terms) {
    return {
      resolved: null,
      violations: items.map(({ path }) => ({ path: [...path, "weight"], code: "OUT_OF_RANGE" })),
    };
  }
  const packageNames = found
    .filter(({ type, detail }) => type === "POINT_PACKAGE" && detail.isPublic)
    .map(({ detail }) => detail.name);
  return { resolved: { providerId, packageNames, terms }, violations: [] };
}

/** 取得した項目を出品に使えない理由を求める。 */
function findItemViolation(lookup: PointsItemLookup): AuctionViolation["code"] | null {
  if (lookup.outcome === "ITEM_NOT_FOUND") return "POINTS_ITEM_NOT_FOUND";
  if (lookup.outcome === "PACKAGE_LIMIT_EXCEEDED") return "OUT_OF_RANGE";
  const { status, calculation } = lookup.data;
  return [status, ...calculation.map((component) => component.status)].includes("INACTIVE")
    ? "POINTS_ITEM_INACTIVE"
    : null;
}

function toComponent({
  evaluationCriterionId,
  weight,
  minimumUnit,
  buyNowEnabled,
  isPublic,
  name,
}: PointsCalculationComponent): PointPackageComponent {
  return {
    evaluationCriterionId,
    weight,
    minimumUnit,
    buyNowEnabled,
    publicName: isPublic ? name : null,
  };
}
