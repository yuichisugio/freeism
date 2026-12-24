import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/licenses")({
  ssr: true,
  component: () => <h1>OSSライセンス</h1>,
});
