import { cn } from "@heroui/react";
import Markdown, { type Components } from "react-markdown";

import { TextLink } from "../app-link.tsx";

const CHAPTER_HEADING = /^(?<title>.+) \{#(?<id>[\w-]+)\}$/;

/**
 * Markdownの本文。
 * 章の見出しは`## 問い合わせ {#contact}`の形で書き、日英で同じIDを付ける。
 * @see ../../../../docs/specification/v0.2.1/details/design-system.ja.html
 */
export function DocumentBody({ markdown, className }: { markdown: string; className?: string }) {
  return (
    <article className={cn("leading-[1.85] wrap-anywhere [&>h1]:mb-3.5", className)}>
      <Markdown components={COMPONENTS}>{markdown}</Markdown>
    </article>
  );
}

/** 本文の章を、目次に並べる順に返す。 */
export function listChapters(markdown: string) {
  return [...markdown.matchAll(/^## (.+)$/gm)].map(([, heading]) => parseHeading(heading!));
}

// --------------------------------------------------

/** 見出しを、表示する文とIDに分ける。 */
function parseHeading(heading: string) {
  const { title = heading, id } = CHAPTER_HEADING.exec(heading)?.groups ?? {};
  return { title, id };
}

const COMPONENTS: Components = {
  h2: ({ children }) => {
    // 章の見出しは、文字だけで書く。
    const { title, id } = parseHeading(children as string);
    return (
      <h2 className="mt-8 mb-2 scroll-mt-20 text-lg" id={id}>
        {title}
      </h2>
    );
  },
  h3: ({ children }) => <h3 className="mt-5.5 mb-1.5 text-[15px] font-bold">{children}</h3>,
  p: ({ children }) => <p className="mb-3">{children}</p>,
  ul: ({ children }) => <ul className="mb-3 list-disc pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="mb-3 list-decimal pl-6">{children}</ol>,
  code: ({ children }) => (
    <code className="bg-default rounded px-1.25 py-px text-[12.5px]">{children}</code>
  ),
  a: ({ href = "", children }) => {
    if (href.startsWith("/")) return <TextLink href={href}>{children}</TextLink>;
    const target = href.startsWith("https:") ? "_blank" : undefined;
    return (
      <a className="underline underline-offset-3" href={href} rel="noreferrer" target={target}>
        {children}
      </a>
    );
  },
};
