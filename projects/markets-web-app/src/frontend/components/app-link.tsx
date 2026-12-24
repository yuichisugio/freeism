import { type ButtonVariants, buttonVariants, cn } from "@heroui/react";
import type { ReactNode } from "react";
import { Link, type LinkProps } from "react-aria-components/Link";

interface AppLinkProps extends Omit<LinkProps, "className" | "children"> {
  href: string;
  className?: string;
  children: ReactNode;
}

/** 画面内のリンク。同じサイトのURLは、画面を読み込み直さずに開く。 */
export function AppLink({ className, ...props }: AppLinkProps) {
  return <Link {...props} className={cn("underline-offset-3 hover:underline", className)} />;
}

/** 文章の中に置くリンク。 */
export function TextLink({ className, ...props }: AppLinkProps) {
  return <AppLink {...props} className={cn("underline", className)} />;
}

/** ボタンの見た目のリンク。 */
export function ButtonLink({
  variant,
  size,
  fullWidth,
  isIconOnly,
  className,
  ...props
}: AppLinkProps & Pick<ButtonVariants, "variant" | "size" | "fullWidth" | "isIconOnly">) {
  return (
    <Link
      {...props}
      className={buttonVariants({ variant, size, fullWidth, isIconOnly, className })}
    />
  );
}
