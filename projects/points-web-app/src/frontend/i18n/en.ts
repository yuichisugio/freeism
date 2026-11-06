import type { Messages } from "./messages";

/**
 * 英語の辞書。
 * @see ./messages.ts
 */
export const en = {
  format: {
    approximately: "≈",
  },
  notFound: {
    title: "Page not found",
    description: "Check that the URL is correct.",
    backToHome: "Back to home",
  },
  staticPages: {
    terms: "Terms of Service",
    privacy: "Privacy Policy",
    docs: "Documentation",
    docsConcept: "Freeism and Points",
    docsUsage: "How to use",
    docsApi: "API",
    licenses: "Open source licenses",
  },
} satisfies Messages;
