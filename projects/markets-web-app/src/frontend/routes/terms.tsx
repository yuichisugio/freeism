import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/terms")({ ssr: true, component: () => <h1>利用規約</h1> });
