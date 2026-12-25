import { Tabs } from "@heroui/react";
import type { ReactNode } from "react";

import { useMessages } from "../i18n/messages";
import { type CsvOperation, hasIncompleteCsvImport } from "./csv-import";

/**
 * 1件ずつのフォームと、CSVでのまとめての入力の切り替え。
 * 入力した内容と未完了の確定の再開を保つよう、選んでいない側も描いたまま隠す。
 * 前に開いたときのCSVの確定が未完了なら、再開の案内を見せるため、CSVを選んだ状態で開く。
 * @see ./csv-import.tsx
 * @see ../routes/settings/exchange.test.tsx
 */
export function InputTabs({
  userId,
  csvOperation,
  form,
  csv,
}: Readonly<{ userId: string; csvOperation: CsvOperation; form: ReactNode; csv: ReactNode }>) {
  const messages = useMessages();
  return (
    <Tabs defaultSelectedKey={hasIncompleteCsvImport(userId, csvOperation) ? "csv" : "form"}>
      <Tabs.ListContainer className="w-fit">
        <Tabs.List aria-label={messages.inputTabs.label} className="whitespace-nowrap">
          <Tabs.Tab id="form">
            {messages.inputTabs.form}
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="csv">
            {messages.inputTabs.csv}
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
      <Tabs.Panel id="form" shouldForceMount className="data-inert:hidden">
        {form}
      </Tabs.Panel>
      <Tabs.Panel id="csv" shouldForceMount className="data-inert:hidden">
        {csv}
      </Tabs.Panel>
    </Tabs>
  );
}
