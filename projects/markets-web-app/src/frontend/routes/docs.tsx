import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/docs")({
  ssr: true,
  component: () => <h1>ドキュメント</h1>,
});
