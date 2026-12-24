import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/help")({ ssr: true, component: () => <h1>ヘルプ</h1> });
