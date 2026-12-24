import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
  ssr: true,
  component: () => <h1>プライバシーポリシー</h1>,
});
