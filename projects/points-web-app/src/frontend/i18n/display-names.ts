import { formatMessage, type Messages } from "./messages";

/**
 * 初回登録で付く表示名。
 * 本人が表示名を変えるまで、APIはこの名前を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 */
const PROVISIONAL_USER_NAME = "仮ユーザー";

/**
 * APIが日本語で返す匿名名の形。
 * 「匿名Aの評価軸」「匿名ABのパッケージ」のように、構成の順の英字と種類を持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */
const ANONYMIZED_NAME_PATTERN = /^匿名([A-Z]+)の(評価軸|パッケージ)$/;

/**
 * 利用者の表示名を、表示言語で示す。
 * 初回登録の表示名と完全に一致する名前だけを訳し、本人が付けた名前は変えない。
 * @see ./display-names.test.ts
 */
export function displayUserName(name: string, messages: Messages): string {
  return name === PROVISIONAL_USER_NAME ? messages.displayNames.provisionalUser : name;
}

/**
 * 匿名表示の要素の名前を、表示言語で組み直す。
 * APIの`anonymized: true`の要素の名前だけに使う。
 * 形が合わない名前は、そのまま示す。
 * @see ./display-names.test.ts
 */
function displayAnonymizedName(name: string, messages: Messages): string {
  const match = ANONYMIZED_NAME_PATTERN.exec(name);
  if (match === null) return name;
  const [, label, kind] = match;
  return formatMessage(
    kind === "評価軸"
      ? messages.displayNames.anonymousCriterion
      : messages.displayNames.anonymousPackage,
    { label: label! },
  );
}

/**
 * APIの`anonymized`を持つ要素の名前を、表示言語で示す。
 */
export function displayTargetName(
  { name, anonymized }: { name: string; anonymized: boolean },
  messages: Messages,
): string {
  return anonymized ? displayAnonymizedName(name, messages) : name;
}
