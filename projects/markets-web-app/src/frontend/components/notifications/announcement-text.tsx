import { type Language, useLanguage } from "../../i18n/language.ts";
import { TextLink } from "../app-link.tsx";

/**
 * 文の中のHTTPS URL。文の区切りの記号は、URLの終わりに含めない。
 * 丸括弧は、`Foo_(bar)`のように、URLの中で対になるときだけ含める。
 */
const HTTPS_URL =
  /(https:\/\/(?:[\w\-.~:/?#[\]@!$&'*+,;=%]|\([\w\-.~:/?#[\]@!$&'*+,;=%]*\))*(?:[\w\-~/#=&%]|\([\w\-.~:/?#[\]@!$&'*+,;=%]*\)))/i;

/**
 * お知らせの、言語ごとの内容から、表示する1つを選ぶ関数を使う。
 * 選択中の言語の入力がなければ、もう一方の言語を選ぶ。
 */
export function useLocalizedContent(): <Content>(content: Partial<Record<Language, Content>>) => {
  language: Language;
  value: Content;
} {
  const selected = useLanguage();
  return (content) => {
    const language = content[selected] === undefined ? (selected === "ja" ? "en" : "ja") : selected;
    // お知らせは、少なくとも一方の言語を持つ。
    return { language, value: content[language]! };
  };
}

/**
 * お知らせの本文。
 * 改行を保ち、HTTPS URLだけをリンクにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export function AnnouncementBody({ language, body }: { language: Language; body: string }) {
  return (
    <p className="wrap-anywhere whitespace-pre-line" lang={language}>
      {/* 分割の位置は変わらず、奇数番目にURLが入る。 */}
      {body.split(HTTPS_URL).map((part, index) =>
        index % 2 === 1 ? (
          <TextLink href={part} key={index} rel="noreferrer">
            {part}
          </TextLink>
        ) : (
          part
        ),
      )}
    </p>
  );
}
