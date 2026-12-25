import { Button } from "@heroui/react";
import { Languages } from "lucide-react";

import { setLanguage, useLanguage } from "../../i18n/language.ts";

const NEXT_LANGUAGES = {
  ja: { language: "en", label: "English" },
  en: { language: "ja", label: "日本語" },
} as const;

/** もう一方の表示言語へ切り替えるボタン。名前は、切替先の言語で示す。 */
export function LanguageButton({
  isIconOnly = false,
  className,
}: {
  isIconOnly?: boolean;
  className?: string;
}) {
  const { language, label } = NEXT_LANGUAGES[useLanguage()];
  return (
    <Button
      aria-label={isIconOnly ? label : undefined}
      className={className}
      isIconOnly={isIconOnly}
      lang={language}
      onPress={() => setLanguage(language)}
      variant="ghost"
    >
      <Languages aria-hidden="true" />
      {!isIconOnly && label}
    </Button>
  );
}
