// The Conversation GUI's actions (renderer -> main over 'codex-gui') and the shape of each one's payload, checked once
// where the payload enters main. The shape only: what a value means (a mode, a port, a link, an edit target) is checked
// by the code that uses it. The payload and result types are in gui-actions.d.cts.
const string = v => typeof v === 'string';
const number = v => typeof v === 'number';
const finite = v => Number.isFinite(v);
const boolean = v => typeof v === 'boolean';
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
const none = v => v === undefined;
const optional = check => v => v === undefined || check(v);
const nullable = check => v => v === null || check(v);
const strings = v => Array.isArray(v) && v.every(string);
const record = check => v => object(v) && Object.values(v).every(check);
const shape = fields => v => object(v) && Object.entries(fields).every(([key, check]) => check(v[key]));

const view = optional(object);
const binding = { cwd: string, configDir: optional(string), agent: optional(string) };
const session = { unsafeMode: optional(boolean), permissionMode: optional(string), promptSuggestions: optional(boolean) };
const artifact = shape({ id: string, revision: optional(number) });
// A decision is one of the request's own: a name, or an amendment object the agent offered.
const response = shape({ decision: optional(v => string(v) || object(v)), answers: optional(record(string)), note: optional(string) });
const PAYLOADS = {
  load: shape(binding),
  connect: shape({ ...binding, ...session }),
  reconnect: shape({ ...session, stopCurrentTurn: optional(boolean), view: optional(nullable(object)) }),
  history: shape({ historyPage: v => v === true, query: optional(string), offset: optional(number), view }),
  'switch-conversation': shape({ conversationId: optional(string), view: optional(nullable(object)) }),
  persist: object,
  'detach-for-terminal': view,
  'adopt-terminal-session': shape({ ...binding, sessionId: optional(string), command: optional(string) }),
  'dispose-pane': none,
  close: view,
  'retain-for-recovery': view,
  'retain-pane': view,
  'diff-turn': shape({ start: optional(string), end: optional(string) }),
  'diff-commits': shape({ since: nullable(string) }),
  'diff-commit': shape({ sha: string }),
  'artifact-search': string,
  'artifact-content': artifact,
  'artifact-preview': artifact,
  'open-artifact': artifact,
  'open-artifact-browser': artifact,
  'save-artifact': artifact,
  servers: none,
  'stop-server': number,
  'open-server': number,
  models: none,
  skills: none,
  'prompt-suggestions': boolean,
  steer: v => string(v) || shape({ text: string, writtenAt: optional(finite) })(v),
  'set-permission-mode': string,
  'pick-attachments': none,
  'adopt-attachments': shape({ from: string, ids: strings }),
  'paste-image': none,
  'attach-image-data': shape({ name: string, data: string }),
  'attach-image-url': string,
  'paste-text': shape({ text: string }),
  'workspace-files': none,
  'harness-commands': none,
  send: shape({ text: string, model: optional(string), effort: optional(string), plan: optional(boolean), attachmentIds: optional(strings), writtenAt: optional(finite) }),
  'edit-from-here': shape({ phase: string, target: object, revertFiles: optional(boolean) }),
  interrupt: none,
  'stop-subagent': string,
  'list-subagents': none,
  'subagent-context': string,
  'message-subagent': shape({ id: string, text: string }),
  'read-linked-file': string,
  image: string,
  command: shape({ name: string, argument: string }),
  respond: shape({ id: v => string(v) || number(v), value: response }),
};

exports.GUI_ACTIONS = Object.keys(PAYLOADS);
exports.guiRequest = (action, value) => {
  if (typeof action !== 'string' || !Object.hasOwn(PAYLOADS, action)) throw Error('Unknown GUI action');
  if (!PAYLOADS[action](value)) throw Error(`Invalid payload for the GUI action ${action}`);
  return { action, value };
};
