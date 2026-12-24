import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import type { DataResponse } from "../../shared/contracts/responses.ts";
import { type ApiRequest, sendApiRequest } from "../api/api-client.ts";
import { API_QUERY_KEY } from "./api-query.ts";
import { shouldRetryQuery } from "./query-client.ts";

/** 確定の要求。`isIdempotent`は、`Idempotency-Key`を必須とするAPIで付ける。 */
export interface ApiCommand extends Pick<ApiRequest, "path" | "body"> {
  method: Exclude<ApiRequest["method"], "QUERY">;
  isIdempotent?: boolean;
}

/**
 * 確定。成功したら、表示中の取得結果を取り直す。
 * `Idempotency-Key`は、同じ内容の再試行では同じ値とし、完了した後と、内容が変わった後に作り直す。
 * @example
 * const placeBid = useApiMutation<BidInput, BidResult>((input) => ({
 *   method: "POST", path: apiPath`/auctions/${auctionId}/bids`, body: input, isIdempotent: true,
 * }));
 * placeBid.mutate(input, { onSuccess: (result) => {} });
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export function useApiMutation<Input = void, Data = void>(toCommand: (input: Input) => ApiCommand) {
  const queryClient = useQueryClient();
  const lastAttempt = useRef<{ content: string[]; key: string }>(undefined);

  return useMutation<Data, Error, Input>({
    mutationFn: async (input) => {
      const { isIdempotent, ...command } = toCommand(input);
      if (!isIdempotent) return sendCommand<Data>(command);

      const content = await listContent(command);
      if (!lastAttempt.current || !isSameContent(lastAttempt.current.content, content)) {
        lastAttempt.current = { content, key: crypto.randomUUID() };
      }
      const data = await sendCommand<Data>({ ...command, idempotencyKey: lastAttempt.current.key });
      lastAttempt.current = undefined;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [API_QUERY_KEY] });
    },
  });
}

/**
 * 確定の前の確認など、操作したときに送る取得。
 * 結果は保存せず、表示中の取得結果も取り直さない。
 */
export function useApiPreview<Input = void, Data = void>(
  toRequest: (input: Input) => Pick<ApiRequest, "path" | "body">,
) {
  return useMutation<Data, Error, Input>({
    mutationFn: async (input) =>
      (await sendApiRequest<DataResponse<Data>>({ method: "QUERY", ...toRequest(input) })).data,
    retry: shouldRetryQuery,
  });
}

// --------------------------------------------------

/** 確定を送り、応答の`data`を返す。`204`では`undefined`になる。 */
async function sendCommand<Data>(request: ApiRequest): Promise<Data> {
  const response = await sendApiRequest<DataResponse<Data> | undefined>(request);
  return response?.data as Data;
}

/**
 * 同じ確定かを比べるための、要求の内容。
 * 選び直した同じ内容のファイルを別の確定としないように、ファイルは中身で比べる。
 */
async function listContent({ method, path, body }: ApiRequest): Promise<string[]> {
  const parts =
    body instanceof FormData
      ? await Promise.all([...body].flat().map((part) => new Response(part).text()))
      : [JSON.stringify(body)];
  return [method, path, ...parts];
}

function isSameContent(previous: string[], next: string[]): boolean {
  return previous.length === next.length && previous.every((part, index) => part === next[index]);
}
