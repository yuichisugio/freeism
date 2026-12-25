import { buttonVariants } from "@heroui/react";
import { Link, type LinkOptions } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

/**
 * 本文の要素のID。
 * キーボードで枠を飛ばして本文へ移るリンクの移動先とする。
 */
export const MAIN_CONTENT_ID = "main-content";

/**
 * 画面の内容に合わせた、本文の幅。
 * `wide`は表とプロフィール、`narrow`は一覧、`reading`は1つの入力、`centered`はログインと手続きに使う。
 */
const WIDTH_CLASS = {
  wide: "",
  narrow: "max-w-190",
  reading: "max-w-155",
  centered: "mx-auto max-w-105 pt-6 md:pt-10",
};

/**
 * 画面の見出しの内容。
 * `badges`は見出しの右、`subtitle`は見出しの下、`actions`は右端に置く。
 */
interface PageHeadingProps {
  title: string;
  mark?: ReactNode;
  badges?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}

/**
 * 1つの画面の本文の枠と見出し。
 * `children`の区画は、同じ間隔で縦に並べる。
 * `back`は、見出しの上に置く親の画面へのリンクとする。
 */
export function PageLayout({
  width = "wide",
  back,
  children,
  ...heading
}: Readonly<
  PageHeadingProps & {
    width?: keyof typeof WIDTH_CLASS;
    back?: { link: LinkOptions; label: string };
    children?: ReactNode;
  }
>) {
  return (
    <MainContent>
      <div className={WIDTH_CLASS[width]}>
        {back !== undefined && (
          <Link
            {...back.link}
            className={buttonVariants({
              variant: "ghost",
              size: "sm",
              className: "mb-2 -ml-2.5 text-muted",
            })}
          >
            <ChevronLeft aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <PageHeading {...heading} isCentered={width === "centered"} />
        <div className="flex flex-col gap-7">{children}</div>
      </div>
    </MainContent>
  );
}

/**
 * 本文の要素。
 * 本文へ移るリンクからフォーカスを受けられるよう、`tabIndex={-1}`とする。
 * サイドバーのない画面では、中央に置く。
 */
export function MainContent({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <main
      id={MAIN_CONTENT_ID}
      tabIndex={-1}
      className="w-full max-w-260 px-4 pt-5 pb-9 outline-none in-data-[frame=header]:mx-auto md:px-8 md:pt-7 md:pb-14"
    >
      {children}
    </main>
  );
}

/**
 * 画面の見出し。
 * ログインと手続きの画面では、印・見出し・説明を上から中央に並べる。
 */
export function PageHeading({
  title,
  mark,
  badges,
  subtitle,
  actions,
  isCentered = false,
}: Readonly<PageHeadingProps & { isCentered?: boolean }>) {
  if (isCentered) {
    return (
      <div className="mb-5 flex flex-col items-center gap-2 text-center">
        {mark}
        <h1 className="text-xl leading-snug font-bold text-balance wrap-anywhere">{title}</h1>
        {subtitle}
      </div>
    );
  }
  return (
    <div className="mb-5 flex flex-wrap items-start gap-x-3 gap-y-2">
      {mark}
      <div className={`min-w-0 flex-1 ${mark === undefined ? "basis-40" : "basis-60 md:basis-80"}`}>
        <div className="flex min-h-9 flex-wrap items-center gap-2">
          <h1 className="text-xl leading-snug font-bold text-balance wrap-anywhere">{title}</h1>
          {badges}
        </div>
        {subtitle}
      </div>
      {actions !== undefined && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
