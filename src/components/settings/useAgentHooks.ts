import { useEffect, useState } from "react";
import { type StatusHookStatus, type UsageHookStatus } from "../../types";

const STATUS_HOOK_DISABLE_FAILED = "Automatic status could not be turned off: Aya could not change the Claude Code or Codex settings. Press Disable to try again.";

/** The Claude Code usage and status hooks Settings can install. Enabling is called after the consent dialog. */
export function useAgentHooks() {
  const [usageHook, setUsageHook] = useState<UsageHookStatus | null>(null);
  const [usageHookBusy, setUsageHookBusy] = useState(false);
  const [statusHook, setStatusHook] = useState<StatusHookStatus | null>(null);
  const [statusHookBusy, setStatusHookBusy] = useState(false);
  const [statusHookError, setStatusHookError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.aya.usageHookStatus().then((status) => {
      if (!cancelled) setUsageHook(status);
    });
    void window.aya.statusHookStatus().then((status) => {
      if (!cancelled) setStatusHook(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Each call keeps its button busy until main answers. Usage: enabling sets a statusLine script in ~/.claude (after
  // the consent dialog), wrapping the user's own; disabling restores it. The Aya process itself never reads a token or
  // calls anything - the script only saves Claude Code's own rate_limits. Automatic status (#38): enabling writes
  // Claude Code Notification/PostToolUse/Stop hooks + a script into ~/.claude (after consent); disabling removes both.
  // The generated script only reports into the current Aya pane and no-ops in any Claude session run outside Aya.
  const busyWhile = <T,>(setBusy: (busy: boolean) => void, setStatus: (status: T) => void, call: () => Promise<T>) => async () => {
    setBusy(true);
    try {
      setStatus(await call());
    } finally {
      setBusy(false);
    }
  };
  const enableUsageHook = busyWhile(setUsageHookBusy, setUsageHook, () => window.aya.installUsageHook());
  const disableUsageHook = busyWhile(setUsageHookBusy, setUsageHook, () => window.aya.uninstallUsageHook());
  const enableStatusHook = () => {
    setStatusHookError(null);
    return busyWhile(setStatusHookBusy, setStatusHook, () => window.aya.installStatusHook())();
  };
  // A failed Disable leaves the switch on, so the user can retry, and says so at the toggle.
  const disableStatusHook = () => {
    setStatusHookError(null);
    return busyWhile(setStatusHookBusy, setStatusHook, () => window.aya.uninstallStatusHook())().catch(() => setStatusHookError(STATUS_HOOK_DISABLE_FAILED));
  };

  return { usageHook, usageHookBusy, enableUsageHook, disableUsageHook, statusHook, statusHookBusy, statusHookError, enableStatusHook, disableStatusHook };
}
