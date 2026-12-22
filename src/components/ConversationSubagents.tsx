import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import type { GuiBridge } from '../../shared/gui-actions.cjs';
import type { GuiProgress } from '../../shared/gui-progress';
import type { GuiSubagentDetail, GuiSubagentList, GuiSubagentStatus, GuiSubagentSummary } from '../../shared/gui-subagents';
import { ipcMessage } from './use-async-action';
import { useModalFocus } from './useModalFocus';
import './conversation-subagents.css';

const EMPTY: GuiSubagentList = { version: -1, agents: [] };
const STATUS: Record<GuiSubagentStatus, string> = {
  starting: 'Starting',
  running: 'Working',
  completed: 'Finished',
  stopped: 'Stopped',
  failed: 'Failed',
};

const isFinished = (agent: GuiSubagentSummary) => agent.status !== 'starting' && agent.status !== 'running';

function updateList(value: unknown): GuiSubagentList | null {
  if (!value || typeof value !== 'object') return null;
  const list = value as GuiSubagentList;
  return Number.isSafeInteger(list.version) && Array.isArray(list.agents) && list.agents.length <= 64
    && list.agents.every(agent => agent && typeof agent.id === 'string' && typeof agent.name === 'string' && Object.hasOwn(STATUS, agent.status))
    ? list : null;
}

function SubagentProgress({ progress }: { progress: GuiProgress }) {
  return <span className="aya-subagent-progress" data-status={progress.status}>
    <span><span>{progress.label}</span><small>{progress.current} / {progress.total}</small></span>
    <progress aria-label={progress.label} value={progress.current} max={progress.total} />
    {progress.detail && <small title={progress.detail}>{progress.detail}</small>}
  </span>;
}

interface Props { api?: GuiBridge; terminalId: string; ready: boolean }

export const ConversationSubagents = memo(function ConversationSubagents({ api, terminalId, ready }: Props) {
  const [list, setList] = useState(EMPTY);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (!api) return;
    let mounted = true, epoch = 0;
    const apply = (value: unknown) => {
      const updated = updateList(value);
      if (updated && mounted) setList(previous => updated.version > previous.version ? updated : previous);
    };
    const off = api.onEvent(terminalId, raw => {
      const event = raw as { method?: string; params?: { list?: unknown } };
      if (event.method === 'aya/subagents') apply(event.params?.list);
      if (event.method === 'aya/sessionEpoch') { epoch++; setList(EMPTY); setSelectedId(null); }
    });
    const requestedEpoch = epoch;
    if (ready) void api.invoke(terminalId, 'list-subagents').then(result => {
      if (epoch === requestedEpoch) apply(result);
    }).catch(() => {});
    return () => { mounted = false; off(); };
  }, [api, ready, terminalId]);

  const section = useRef<HTMLElement>(null);
  if (!api || !list.agents.length) return null;
  const selected = list.agents.find(agent => agent.id === selectedId);
  const finished = list.agents.filter(isFinished).map(agent => agent.id);
  const closeAgents = (ids: string[]) => {
    // Their buttons are about to go: keep the keyboard on a card that stays, else in the composer.
    const stays = list.agents.find(agent => !ids.includes(agent.id));
    const next = stays ? section.current?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(stays.id)}"]`) : section.current?.closest('.aya-conversation')?.querySelector<HTMLElement>('form textarea');
    setSelectedId(null);
    setList(old => ({ ...old, agents: old.agents.filter(agent => !ids.includes(agent.id)) }));
    void api.invoke(terminalId, 'close-subagents', ids).catch(() => {});
    window.setTimeout(() => next?.focus());
  };
  return <>
    <section className="aya-subagents" aria-label="Subagents" ref={section}>
      <div className="aya-subagents-heading">
        <strong>Subagents <span>{list.agents.length}</span></strong>
        {finished.length > 1 && <button type="button" onClick={() => closeAgents(finished)}>Close {finished.length} finished</button>}
      </div>
      <div className="aya-subagent-cards">
        {list.agents.map(agent => <div key={agent.id} className="aya-subagent-item"><button
          className="aya-subagent-card"
          type="button"
          data-agent={agent.id}
          aria-label={`Open subagent ${agent.name}`}
          aria-description={agent.progress ? `${STATUS[agent.status]}. ${agent.progress.label} ${agent.progress.current} of ${agent.progress.total}` : agent.activity || STATUS[agent.status]}
          aria-haspopup="dialog"
          data-status={agent.status}
          onClick={() => setSelectedId(agent.id)}
        >
          <span className="aya-subagent-card-title"><b title={agent.name}>{agent.name}</b><small>{STATUS[agent.status]}</small></span>
          {agent.progress ? <SubagentProgress progress={agent.progress} /> : agent.activity && <span className="aya-subagent-card-activity" title={agent.activity}>{agent.activity}</span>}
        </button>
          {isFinished(agent) && <button type="button" className="aya-gui-icon-button aya-subagent-close" aria-label={`Close subagent ${agent.name}`} title="Close" onClick={() => closeAgents([agent.id])}><span className="aya-gui-icon" aria-hidden="true">close</span></button>}
        </div>)}
      </div>
    </section>
    {selected && <SubagentContext key={selected.id} api={api} terminalId={terminalId} agent={selected} ready={ready} close={() => setSelectedId(null)} dismiss={() => closeAgents([selected.id])} />}
  </>;
});

function SubagentContext({ api, terminalId, agent, ready, close, dismiss }: {
  api: GuiBridge; terminalId: string; agent: GuiSubagentSummary; ready: boolean; close: () => void; dismiss: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useModalFocus(root, close);
  const [detail, setDetail] = useState<GuiSubagentDetail | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [receipt, setReceipt] = useState('');
  const latestRevision = useRef(agent.revision);
  useEffect(() => { latestRevision.current = agent.revision; }, [agent.revision]);
  useEffect(() => {
    let mounted = true, fetched = -1, reading = false;
    const refresh = async () => {
      if (reading || latestRevision.current === fetched) return;
      reading = true;
      const requestedRevision = latestRevision.current;
      try {
        const updated = await api.invoke(terminalId, 'subagent-context', agent.id);
        if (mounted) setDetail(updated);
        fetched = updated?.agent.revision ?? requestedRevision;
      } catch (failure) {
        fetched = requestedRevision;
        if (mounted) setError(ipcMessage(failure) || 'Could not load the subagent context.');
      } finally { reading = false; }
    };
    void refresh();
    // Read one bounded transcript only while its context is open.
    const timer = window.setInterval(() => void refresh(), 250);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [agent.id, api, terminalId]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!agent.messageMode || !draft.trim() || sending || stopping || !ready) return;
    setError(''); setReceipt(''); setSending(true);
    try {
      const mode = await api.invoke(terminalId, 'message-subagent', { id: agent.id, text: draft.trim() });
      setReceipt(mode === 'direct' ? 'Sent to subagent.' : 'Parent agent was asked to forward your message.');
      setDraft('');
    } catch (failure) { setError(ipcMessage(failure) || 'Could not send the message.'); }
    finally { setSending(false); }
  }

  async function stop() {
    if (!agent.canStop || stopping || !ready) return;
    setError(''); setReceipt(''); setStopping(true);
    try { await api.invoke(terminalId, 'stop-subagent', agent.id); }
    catch (failure) { setError(ipcMessage(failure) || 'Could not stop the subagent.'); }
    finally { setStopping(false); }
  }

  return <div className="aya-subagent-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="aya-subagent-dialog" role="dialog" aria-modal="true" aria-label={`Subagent ${agent.name}`} ref={root}>
      <div className="aya-subagent-dialog-heading">
        <button type="button" onClick={close}>Back to conversation</button>
        {agent.canStop && <button type="button" disabled={!ready || stopping} onClick={() => void stop()}>{stopping ? 'Stopping…' : 'Stop subagent'}</button>}
        {isFinished(agent) && <button type="button" onClick={dismiss}>Close subagent</button>}
      </div>
      <div className="aya-subagent-context">
        <h2>{agent.name}</h2>
        <p className="aya-subagent-context-status">{STATUS[agent.status]}</p>
        {detail?.task && <details open><summary>Task</summary><p>{detail.task}</p></details>}
        {agent.progress && <SubagentProgress progress={agent.progress} />}
        {agent.activity && <p className="aya-subagent-context-activity">{agent.activity}</p>}
        {detail?.entries.map(item => <article key={item.id} data-kind={item.kind}>
          <strong>{{ assistant: 'Subagent', user: 'You', relay: 'Requested via parent', tool: 'Tool', result: 'Result' }[item.kind]}</strong>
          <p>{item.text}</p>
        </article>)}
        {detail?.output && <details open><summary>Output</summary><pre>{detail.output}</pre></details>}
      </div>
      {(error || receipt || agent.messageMode) && <form className="aya-subagent-form" onSubmit={send}>
        {error && <p role="alert" className="aya-gui-error">{error}</p>}
        {receipt && <p role="status">{receipt}</p>}
        {agent.messageMode && <>
          <textarea aria-label="Message to subagent" placeholder="Message to subagent…" value={draft} maxLength={12000} onChange={event => setDraft(event.target.value)} />
          <button type="submit" className="aya-gui-send" disabled={!ready || sending || stopping || !draft.trim()}>{agent.messageMode === 'via-parent' ? 'Send via parent' : 'Send message'}</button>
        </>}
      </form>}
    </div>
  </div>;
}
