import type { GuiEvent } from '../shared/codex-gui';
import type { GuiSubagentDetail, GuiSubagentEntry, GuiSubagentList, GuiSubagentSummary } from '../shared/gui-subagents';
import type { GuiProgress } from '../shared/gui-progress';
import { progressUpdate } from './gui-progress';

const AGENT_LIMIT = 64;
const ENTRY_LIMIT = 32;
const ENTRY_TEXT_LIMIT = 2000;
const OUTPUT_LIMIT = 12000;
const PROGRESS_LIMIT = 12;

const isActive = (agent: GuiSubagentSummary) => agent.status === 'starting' || agent.status === 'running';

interface SubagentRecord extends GuiSubagentDetail {
  progresses: Map<string, GuiProgress>;
  /** The user closed it: left out of the list until it works again. */
  closed?: boolean;
}

export class GuiSubagentStore {
  private records = new Map<string, SubagentRecord>();
  private version = 0;
  private notification: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly emit: (event: GuiEvent) => void) {}

  has(id: string) { return this.records.has(id); }
  get(id: string) { return this.records.get(id)?.agent; }
  list(): GuiSubagentList {
    const agents = [...this.records.values()].filter(({ closed }) => !closed).map(({ agent }) => agent).reverse();
    return { version: this.version, agents: [...agents.filter(isActive), ...agents.filter(agent => !isActive(agent))] };
  }
  detail(id: string): GuiSubagentDetail | null {
    const record = this.records.get(id);
    return record ? { agent: record.agent, task: record.task, entries: record.entries, output: record.output } : null;
  }

  update(id: string, change: Partial<Omit<GuiSubagentSummary, 'id' | 'revision'>>, task?: string): void {
    if (!id || id.length > 200) return;
    let record = this.records.get(id);
    if (!record) {
      if (this.records.size >= AGENT_LIMIT) {
        const finished = [...this.records].find(([, candidate]) => !isActive(candidate.agent));
        if (!finished) return;
        this.records.delete(finished[0]);
      }
      record = { agent: { id, name: 'Subagent', status: 'starting', canStop: false, revision: 0 }, task: '', entries: [], output: '', progresses: new Map() };
      this.records.set(id, record);
    }
    const limitedTask = task?.slice(0, 12000) || record.task;
    const updated = { ...change, ...(change.name ? { name: change.name.slice(0, 180) } : {}), ...(change.activity ? { activity: change.activity.slice(0, 240) } : {}) };
    if (limitedTask === record.task && Object.entries(updated).every(([key, value]) => Object.is(value, record.agent[key as keyof GuiSubagentSummary]))) return;
    record.task = limitedTask;
    record.agent = { ...record.agent, ...updated };
    if (isActive(record.agent)) record.closed = false;
    this.changed(record);
  }

  /** Takes finished subagents off the list; one that still works stays. */
  close(ids: string[]): void {
    const closing = ids.map(id => this.records.get(id)).filter(record => record && !record.closed && !isActive(record.agent));
    for (const record of closing) record!.closed = true;
    if (closing.length) this.changed();
  }

  entry(id: string, entry: GuiSubagentEntry, append = false): void {
    const record = this.records.get(id);
    if (!record || !entry.id || !entry.text) return;
    const previous = record.entries.find(value => value.id === entry.id);
    const value = { ...entry, text: (append ? (previous?.text || '') + entry.text : entry.text).slice(-ENTRY_TEXT_LIMIT) };
    record.entries = previous ? record.entries.map(item => item === previous ? value : item) : [...record.entries.slice(1 - ENTRY_LIMIT), value];
    this.changed(record);
  }

  appendOutput(id: string, delta: string): void {
    const record = this.records.get(id);
    if (!record || !delta) return;
    record.output = (record.output + delta).slice(-OUTPUT_LIMIT);
    this.changed(record);
  }

  reportProgress(id: string, args: Record<string, unknown>): GuiProgress {
    const record = this.records.get(id);
    if (!record || !isActive(record.agent)) throw Error('This subagent is no longer active');
    const previous = typeof args.progressId === 'string' ? record.progresses.get(args.progressId) : undefined;
    const progress = progressUpdate(args, previous);
    if (!previous && record.progresses.size >= PROGRESS_LIMIT) record.progresses.delete(record.progresses.keys().next().value!);
    record.progresses.set(progress.id, progress);
    this.update(id, { progress });
    return progress;
  }

  finish(id: string, status: 'completed' | 'stopped' | 'failed'): void {
    const agent = this.get(id);
    if (!agent) return;
    const progress = agent.progress?.status === 'running'
      ? { ...agent.progress, status: status === 'failed' ? 'failed' as const : 'paused' as const }
      : agent.progress;
    this.update(id, { status, canStop: false, messageMode: undefined, activity: undefined, progress });
  }

  finishActive(): void {
    for (const { agent } of this.records.values()) if (isActive(agent)) this.finish(agent.id, 'stopped');
  }

  clear(): void {
    this.records.clear();
    this.changed();
  }

  private changed(record?: SubagentRecord): void {
    this.version++;
    if (record) record.agent = { ...record.agent, revision: this.version };
    // A tool or message can stream many deltas between frames. The parent
    // receives one small list, and only the inspected child fetches its log.
    this.notification ??= setTimeout(() => {
      this.notification = undefined;
      this.emit({ method: 'aya/subagents', params: { list: this.list() } });
    }, 75);
    this.notification.unref?.();
  }
}
