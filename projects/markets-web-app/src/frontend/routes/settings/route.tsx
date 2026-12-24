import { createFileRoute, Outlet } from "@tanstack/react-router";

import { SettingsLayout } from "../../components/settings/settings-layout.tsx";

export const Route = createFileRoute("/settings")({
  component: () => (
    <SettingsLayout>
      <Outlet />
    </SettingsLayout>
  ),
});
