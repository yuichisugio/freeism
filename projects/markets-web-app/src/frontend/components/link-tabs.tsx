import { useLocation } from "@tanstack/react-router";

import { AppLink } from "./app-link.tsx";

/**
 * 同じ種類の画面を、リンクで切り替えるタブ。
 * @example <LinkTabs items={[{ href: "/me/histories/bids", label: "入札履歴" }]} label="履歴の種類" />
 */
export function LinkTabs({
  label,
  items,
}: {
  label: string;
  items: { href: string; label: string }[];
}) {
  const pathname = useLocation({ select: (location) => location.pathname });
  return (
    <nav aria-label={label} className="mb-5.5 max-wide:-mx-4">
      <ul className="border-separator flex gap-0.5 overflow-x-auto border-b max-wide:px-2">
        {items.map((item) => (
          <li key={item.href}>
            <AppLink
              aria-current={item.href === pathname ? "page" : undefined}
              className="text-muted hover:text-foreground aria-[current=page]:text-foreground block border-b-2 border-transparent px-3 py-2 whitespace-nowrap -outline-offset-2 hover:no-underline aria-[current=page]:border-b-current aria-[current=page]:font-semibold"
              href={item.href}
            >
              {item.label}
            </AppLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
