import { displayIpcError } from "./update-spawn";

const TERMINAL_CLOSE_TIMEOUT_MS = 6_000;

/** Closing a view can finish even if the host cannot acknowledge the stop. */
export async function stopTerminalForClose(id: string): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      window.aya.ptyKill(id),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The terminal host did not respond.")), TERMINAL_CLOSE_TIMEOUT_MS);
      }),
    ]);
    return null;
  } catch (error) {
    return displayIpcError(error);
  } finally {
    clearTimeout(timer);
  }
}

export function terminalRestartRefusal(name: string, error: unknown): string {
  return `Aya did not restart ${name}: it could not confirm that the old terminal stopped, so the pane was kept. Check the terminal host in Settings > Diagnostics before trying again.\n\n${displayIpcError(error)}`;
}
