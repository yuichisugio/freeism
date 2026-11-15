import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import type { SuccessBody } from "../../shared/contracts/success-body";
import { ApiError, requestApi } from "../api/api-client";
import { API_QUERY_KEY_ROOT } from "./api-query";
import {
  type CsvConfirmation,
  findIncompleteOperation,
  type IncompleteOperation,
  removeIncompleteOperation,
  saveIncompleteOperation,
} from "./incomplete-operations";

/**
 * `completion: INCOMPLETE`の確定要求を自動で再送する間隔（3秒）。
 * 回数制限の60秒600回の枠に、ほかの取得の余地を残して収まる間隔とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
const RESEND_INTERVAL_MS = 3_000;

/**
 * 再送の間隔を延ばし始める、同じ進み具合の`INCOMPLETE`の続いた回数（20回、約1分）。
 * 他人の未完了の訂正を待つ間のように進まない再送で、無料枠のWorkersの回数を使い続けないようにする。
 */
const RESEND_BACKOFF_THRESHOLD = 20;

/**
 * 延ばした再送の間隔の上限（60秒）。
 */
const MAX_RESEND_INTERVAL_MS = 60_000;

/**
 * 確定の応答の`data`。
 * 分配・訂正を伴う確定は、進み具合`completion`を返す。
 */
type CommitData = { completion?: "COMPLETED" | "INCOMPLETE" };

/**
 * 確定の要求の内容。
 * JSONの確定は要求本文、CSVの確定は選んだファイルと確認の結果とする。
 */
type CommitRequest = { body: unknown } | { csv: CsvConfirmation & { file: File } };

/**
 * 1回の送信の内容。
 * `payload`は送る本文とし、CSVは選んだファイルを入れたmultipartの本文とする。
 * `resumes`は、未完了の確定要求の続きを送る場合とし、回数の制限の待ち時間の後に自動で送り直す。
 * `signal`は、送信を始めた時点の画面の中止の合図とする。
 * StrictModeで効果をやり直したときに、片付けた側の送信が後の合図を読まないよう、`mutate()`を呼ぶ時点で渡す。
 */
interface Submission {
  operation: IncompleteOperation;
  payload: unknown;
  resumes: boolean;
  signal: AbortSignal;
}

/**
 * 待ち時間の後に解決する。
 * 中止の合図を受けたら、待たずに中止の理由で失敗する。
 */
function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 同じ確定の要求か。
 * 同じ要求の再試行は同じ`Idempotency-Key`で送り、内容や確認の結果が変わった要求は新しいキーで送る。
 * CSVの内容はファイルの内容のSHA-256と`validationHash`でサーバーが照らすため、確認の結果で比べる。
 */
function isSameRequest(operation: IncompleteOperation, request: CommitRequest): boolean {
  if ("csv" in request) {
    return (
      "csv" in operation &&
      operation.csv.validationHash === request.csv.validationHash &&
      operation.csv.rowCount === request.csv.rowCount
    );
  }
  return "body" in operation && JSON.stringify(operation.body) === JSON.stringify(request.body);
}

/**
 * 同じ進み具合の`INCOMPLETE`が続いた回数から、次の再送までの間隔を求める。
 * 20回続いたら、それ以後は回ごとに間隔を倍にし、60秒を上限とする。
 */
function resendIntervalOf(repeatCount: number): number {
  const doublings = Math.max(0, repeatCount - RESEND_BACKOFF_THRESHOLD + 1);
  return Math.min(RESEND_INTERVAL_MS * 2 ** doublings, MAX_RESEND_INTERVAL_MS);
}

/**
 * 一部を確定した後の失敗が、確定済みの位置を示すProblem Detailsの拡張項目。
 * CSVの行`lastCompletedRow`、月別評価方式の月`lastCompletedMonth`、直接評価の件`lastCompletedEntry`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
const COMPLETED_POSITION_KEYS = ["lastCompletedRow", "lastCompletedMonth", "lastCompletedEntry"];

/**
 * 一部を確定した後の失敗で、確定済みの位置を返したか。
 */
export function hasCompletedPosition(error: ApiError): boolean {
  const { problem } = error;
  return problem !== null && COMPLETED_POSITION_KEYS.some((key) => key in problem);
}

/**
 * 送り直しても結果の変わらない失敗か。
 * 要求の内容や権限による失敗（4xx）は、保存した確定要求を消す。
 * ログインし直せば通る`401`、待てば通る`429`と、確定済みの位置を返した失敗は、同じキーで送り直せるよう残す。
 * ただし`409 CONFIRMATION_CHANGED`は、確定済みの位置があっても、同じキーで送り直すと同じ失敗になるため消す。
 * 通信の失敗・中止とサーバーの一時的な失敗（5xx）も残す。
 */
function isFinalFailure(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status >= 500) return false;
  if (error.status === 401 || error.status === 429) return false;
  if (error.code === "CONFIRMATION_CHANGED") return true;
  return !hasCompletedPosition(error);
}

/**
 * 同じ`Idempotency-Key`で、違う内容の確定要求を送った失敗か。
 * CSVの再開では、本人が違うファイルを選んだ場合に起きる。
 * CSVの確定要求は本人が取りやめるまで残すため、この失敗では消さない。
 */
function isKeyReused(error: ApiError): boolean {
  return error.code === "IDEMPOTENCY_KEY_REUSED";
}

// --------------------------------------------------

/**
 * 確認の後の確定を送る。
 * 画面を開いた後の最初の`commit()`で、`Idempotency-Key`を`crypto.randomUUID()`で作る。
 * 同じ確定の再試行は同じキーで送り、確定が完了するか内容が変わったら次の`commit()`で新しいキーを作る。
 * 失敗した確定は、自動では再試行しない。
 * `409 CONFIRMATION_CHANGED`では`onConfirmationChanged`に失敗を渡し、確認をやり直させる。
 * 確認の`validationHash`を持たない確定（作成など）は、`onConfirmationChanged`を省く。
 * 確定が完了したら、`onCompleted`に完了の応答の`data`を渡し、失敗したら`onFailed`に失敗を渡す。
 * 画面を離れたことによる中止は、確定の失敗として扱わない。
 * `completion: INCOMPLETE`では同じキーで3秒ごとに自動で再送し、同じ進み具合が20回続いたら間隔を倍にしていく（上限60秒）。
 * 自動の再送が回数の制限（429）になったら、`Retry-After`だけ待つ。
 * 送る前に確定要求を`localStorage`へ保存し、完了・再送できない失敗・内容を変えた確定・取りやめ（`discardPending()`）で消す。
 * 同じ画面を開くと、同じユーザーIDの保存から24時間以内のJSONの確定要求を同じキーで再開する。
 * CSVはファイルの内容を保存しないため、`pendingCsv`でファイルの選び直しを求め、選び直したファイルで`commit()`を呼ぶと再開する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./use-confirmed-commit.test.tsx
 */
export function useConfirmedCommit<TData extends CommitData>({
  userId,
  operationId,
  path,
  method = "POST",
  onConfirmationChanged,
  onCompleted,
  onFailed,
}: {
  userId: string;
  operationId: string;
  path: string;
  method?: "POST" | "PATCH";
  onConfirmationChanged?: (error: ApiError) => void;
  onCompleted?: (data: TData) => void;
  onFailed?: (error: Error) => void;
}) {
  const queryClient = useQueryClient();
  // 画面を開いたときに、同じユーザーIDの保存した確定要求を読む。
  // アカウントの切替は文書を読み込み直すため、開いた後の利用者は変わらない。
  // `lastOperation`は、同じ要求の再試行で同じキーを使うための、最後に送った確定要求とする。
  const [resumable] = useState(() => findIncompleteOperation({ userId, operationId, path }));
  const lastOperation = useRef(resumable);
  const abortController = useRef(new AbortController());
  const [progress, setProgress] = useState<TData>();
  const [pendingCsv, setPendingCsv] = useState(
    resumable !== null && "csv" in resumable ? resumable.csv : null,
  );
  const [retryWaitSeconds, setRetryWaitSeconds] = useState<number | null>(null);

  const mutation = useMutation({
    mutationFn: async ({ operation, payload, resumes, signal }: Submission): Promise<TData> => {
      saveIncompleteOperation(operation);
      let continues = resumes;
      // 同じ進み具合の`INCOMPLETE`が続いた回数と、比べるための前回の進み具合。
      let repeatCount = 0;
      let previousProgress: string | null = null;
      for (;;) {
        try {
          const { data } = await requestApi<SuccessBody<TData>>(path, {
            method,
            body: payload,
            idempotencyKey: operation.idempotencyKey,
            signal,
          });
          setProgress(data);
          if (data.completion !== "INCOMPLETE") {
            removeIncompleteOperation(operation.idempotencyKey);
            if (lastOperation.current === operation) lastOperation.current = null;
            return data;
          }
          continues = true;
          const progressText = JSON.stringify(data);
          repeatCount = progressText === previousProgress ? repeatCount + 1 : 1;
          previousProgress = progressText;
          await wait(resendIntervalOf(repeatCount), signal);
        } catch (error) {
          if ("csv" in operation && error instanceof ApiError && isKeyReused(error)) {
            // 再開で違うファイルを選んだ場合は、保存した確定要求を残し、ファイルの選び直しを待つ。
            setPendingCsv(operation.csv);
            throw error;
          }
          if (!(continues && error instanceof ApiError && error.status === 429)) {
            if (isFinalFailure(error)) removeIncompleteOperation(operation.idempotencyKey);
            throw error;
          }
          const seconds = error.retryAfterSeconds ?? RESEND_INTERVAL_MS / 1000;
          setRetryWaitSeconds(seconds);
          await wait(seconds * 1000, signal);
          setRetryWaitSeconds(null);
        }
      }
    },
    // 途中まで確定した後の失敗や中止でも、残高などが変わり得るため、成否によらず取得結果を古いものにする。
    onSettled: () => queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT }),
    onSuccess: (data) => onCompleted?.(data),
    onError: (error, { signal }) => {
      if (signal.aborted) return;
      if (error instanceof ApiError && error.code === "CONFIRMATION_CHANGED") {
        onConfirmationChanged?.(error);
      }
      onFailed?.(error);
    },
  });
  const { mutate } = mutation;

  // 同じ画面を開いたら、保存から24時間以内のJSONの確定要求を同じキーで再開する。
  // 画面を離れたら、送信中の要求と待ち時間を止め、保存した確定要求は次に開いたときに再開する。
  useEffect(() => {
    const controller = new AbortController();
    abortController.current = controller;
    if (resumable !== null && "body" in resumable) {
      mutate({
        operation: resumable,
        payload: resumable.body,
        resumes: true,
        signal: controller.signal,
      });
    }
    return () => controller.abort();
  }, [resumable, mutate]);

  /**
   * 確定を送る。
   * 前回と同じ要求なら同じ`Idempotency-Key`で送る。
   * 違う要求なら、本人が前の要求を取りやめたものとして前の確定要求を消し、新しいキーで送る。
   */
  function commit(request: CommitRequest): void {
    const previous = lastOperation.current;
    const isRetry = previous !== null && isSameRequest(previous, request);
    if (!isRetry) {
      if (previous !== null) removeIncompleteOperation(previous.idempotencyKey);
      setProgress(undefined);
    }
    const operation = isRetry
      ? previous
      : {
          userId,
          operationId,
          path,
          idempotencyKey: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
          ...("csv" in request
            ? {
                csv: {
                  validationHash: request.csv.validationHash,
                  rowCount: request.csv.rowCount,
                },
              }
            : { body: request.body }),
        };
    lastOperation.current = operation;
    setPendingCsv(null);
    mutate({
      operation,
      payload: "csv" in request ? csvFormOf(request.csv) : request.body,
      resumes: isRetry && pendingCsv !== null,
      signal: abortController.current.signal,
    });
  }

  /**
   * 再開を待つ確定要求や、失敗で残った確定要求を、本人の操作で取りやめる。
   * 保存した確定要求を消し、次の`commit()`は新しいキーで送る。
   * 送信中の自動の再送は止めないため、送信中でないときに使う。
   */
  function discardPending(): void {
    if (lastOperation.current !== null) {
      removeIncompleteOperation(lastOperation.current.idempotencyKey);
    }
    lastOperation.current = null;
    setPendingCsv(null);
  }

  return {
    commit,
    discardPending,
    /** 選び直したファイルで再開を待つ、CSVの未完了の確定要求の確認の結果。 */
    pendingCsv,
    /** 最後に受け取った確定の応答の`data`。未完了の間の進み具合の表示に使う。 */
    progress,
    /** 回数の制限で、自動の再送を待っている秒数。 */
    retryWaitSeconds,
    isPending: mutation.isPending,
    isCompleted: mutation.isSuccess,
    error: mutation.error,
    /**
     * 失敗の後も保存した確定要求が残り、同じキーで送り直せるか。
     * 通信の失敗・5xxのように成否が分からない失敗も含み、一部を確定済みのことがある。
     */
    canResend: mutation.error !== null && !isFinalFailure(mutation.error),
    /** 前の確定の成否の表示を消す。新しい内容の確認を始めるときに使う。 */
    reset: mutation.reset,
  };
}

/**
 * CSVの確定のmultipartの本文を作る。
 */
function csvFormOf({ file, validationHash }: { file: File; validationHash: string }): FormData {
  const form = new FormData();
  form.set("file", file);
  form.set("validationHash", validationHash);
  return form;
}
