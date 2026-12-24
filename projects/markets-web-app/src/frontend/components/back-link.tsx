import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

import { ButtonLink } from "./app-link.tsx";

/** 見出しの上に置く、親の画面へ戻るリンク。 */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <ButtonLink className="mb-1.5 -ml-2.5" href={href} size="sm" variant="ghost">
      <ChevronLeft aria-hidden="true" />
      {children}
    </ButtonLink>
  );
}
