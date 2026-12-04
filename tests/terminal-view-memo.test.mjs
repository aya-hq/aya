// TerminalView is memoized: a change to a field of its terminal that it renders re-renders it, any other change does not.
import { test } from "node:test";
import assert from "node:assert/strict";

const { TerminalView } = await import("../dist-test/components/TerminalView.js");
const props = { terminal: { id: "t", projectSlug: "p", presetId: "shell", name: "t", status: "running", bell: false, exitCode: null }, preset: { id: "shell" }, restartTrigger: 0 };
const withTerminal = (change) => ({ ...props, terminal: { ...props.terminal, ...change } });

test("a change of the remote control mode alone re-renders the pane; a bell or status does not", () => {
  for (const change of [{ remoteReadOnly: true }, { remoteControlled: true }, { remoteHost: "mac" }, { working: true }]) {
    assert.equal(TerminalView.compare(props, withTerminal(change)), false, JSON.stringify(change));
  }
  assert.equal(TerminalView.compare(props, withTerminal({ bell: true, status: "idle" })), true);
});
