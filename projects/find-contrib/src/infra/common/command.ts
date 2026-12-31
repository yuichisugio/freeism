/**
 * コマンドの入口で共通に使う、エラーの見せ方と終了コード。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 */

/** 利用者に文だけを見せるエラー。 */
export class CommandError extends Error {}

/**
 * コマンドの本体を実行する。
 * 利用者が直せるエラーは文だけを出して終了コード1にし、ほかのエラーはそのまま投げる。
 */
export async function runCommand(main: () => Promise<void>): Promise<void> {
  try {
    await main();
  } catch (error) {
    const { code } = error as { code?: string };
    if (!(error instanceof CommandError) && !code?.startsWith("ERR_PARSE_ARGS")) throw error;
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
