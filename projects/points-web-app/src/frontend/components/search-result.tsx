import { Link, linkOptions } from "@tanstack/react-router";

import type { SearchResultItem } from "../../shared/contracts/search";
import { displayUserName } from "../i18n/display-names";
import { formatMessage, useMessages } from "../i18n/messages";
import { TargetBadges } from "./target-display";

/**
 * 検索結果の1件の名前を、表示言語で示す。
 * 利用者の名前は表示名とし、初回登録の表示名は訳す。
 */
export function useSearchResultName(): (item: SearchResultItem) => string {
  const messages = useMessages();
  return (item) => (item.type === "USER" ? displayUserName(item.name, messages) : item.name);
}

/**
 * 検索結果の1件の種類・ID・状態のバッジ。
 * 非公開・停止中と、本人が編集できる場合のバッジを、該当するときだけ表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#検索画面の一覧と絞り込み
 */
export function SearchResultDetails({ item }: Readonly<{ item: SearchResultItem }>) {
  const messages = useMessages();
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted">{messages.targets.types[item.type]}</span>
      <span className="text-muted">{formatMessage(messages.targets.id, { id: item.id })}</span>
      <TargetBadges isPublic={item.isPublic} status={item.status} editable={item.editable} />
    </span>
  );
}

/**
 * 検索結果の1件のプロフィールへの移動先。
 * 検索の画面のリンクと、ヘッダーの検索のダイアログの移動で共有する。
 * 非公開の対象は、編集できる本人にも見つからない画面となる。
 * @see https://tanstack.com/router/latest/docs/framework/react/guide/link-options
 */
export function searchResultLinkOptions(item: SearchResultItem) {
  switch (item.type) {
    case "USER":
      return linkOptions({ to: "/user-profile/$userId", params: { userId: item.id } });
    case "EVALUATION_CRITERION":
      return linkOptions({
        to: "/criteria/$evaluationCriterionId",
        params: { evaluationCriterionId: item.id },
      });
    case "POINT_PACKAGE":
      return linkOptions({ to: "/package/$pointPackageId", params: { pointPackageId: item.id } });
  }
}

/**
 * 評価軸の交換倍率の一覧への移動先。
 */
export function exchangeRatesLinkOptions(evaluationCriterionId: string) {
  return linkOptions({
    to: "/criteria/$evaluationCriterionId/exchange-rates",
    params: { evaluationCriterionId },
  });
}

/**
 * 検索結果の1件のプロフィールへのリンク。
 */
export function SearchResultLink({ item }: Readonly<{ item: SearchResultItem }>) {
  const nameOf = useSearchResultName();
  return (
    <Link {...searchResultLinkOptions(item)} className="font-bold underline">
      {nameOf(item)}
    </Link>
  );
}

/**
 * 検索結果の1件から開ける、プロフィール以外の画面への導線。
 * 評価軸には交換倍率の一覧を、本人が編集できる評価軸・パッケージには管理画面を置く。
 * 管理画面では、非公開の対象も確認できる。
 */
export function SearchResultActions({ item }: Readonly<{ item: SearchResultItem }>) {
  const messages = useMessages();
  const className = "text-sm underline";
  return (
    <span className="flex flex-wrap gap-4">
      {item.type === "EVALUATION_CRITERION" && (
        <Link {...exchangeRatesLinkOptions(item.id)} className={className}>
          {messages.search.exchangeRates}
        </Link>
      )}
      {item.editable && item.type === "EVALUATION_CRITERION" && (
        <Link
          to="/criteria/$evaluationCriterionId/manage"
          params={{ evaluationCriterionId: item.id }}
          className={className}
        >
          {messages.search.manage}
        </Link>
      )}
      {item.editable && item.type === "POINT_PACKAGE" && (
        <Link
          to="/package/$pointPackageId/manage"
          params={{ pointPackageId: item.id }}
          className={className}
        >
          {messages.search.manage}
        </Link>
      )}
    </span>
  );
}
