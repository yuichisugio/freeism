import { createFileRoute } from "@tanstack/react-router";

import { NotFoundScreen } from "../components/layout/error-screens.tsx";

/**
 * ほかの経路に一致しないURL。
 * 1つの画面として描画し、SPAの初期HTMLから、ほかの画面と同じように切り替える。
 */
export const Route = createFileRoute("/$")({ component: NotFoundScreen });
