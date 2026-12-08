import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { GuiEvent } from '../../shared/codex-gui';
import type { GuiPaneInvoke, GuiSkill } from '../../shared/gui-actions.cjs';
import { insertMention, mentionQueryAt, rankMentions } from '../gui-mentions';
import { useActiveOptionInView } from './useActiveOptionInView';

export type SlashSource = 'aya' | 'agent' | 'skill';
export interface SlashEntry { name: string; description: string; argumentHint?: string; source: SlashSource }

const FILES_TTL_MS = 15000;
const SLASH_LIMIT = 40;
const MENTION_LIMIT = 8;
const SOURCE_LABEL: Record<SlashSource, string> = { aya: 'Aya', agent: 'agent', skill: 'skill' };

/** Aya's commands first, then the agent's own commands and skills it lists, each name once; prefix matches first. */
export function slashEntries(query: string, aya: readonly { name: string; description: string }[], agent: readonly GuiSkill[], skills: readonly GuiSkill[]): SlashEntry[] {
  const seen = new Set<string>(), all: SlashEntry[] = [];
  const add = (list: readonly { name: string; description: string; argumentHint?: string }[], source: SlashSource) => {
    for (const item of list) if (!seen.has(item.name)) { seen.add(item.name); all.push({ ...item, source }); }
  };
  add(aya, 'aya'); add(agent, 'agent'); add(skills, 'skill');
  const q = query.toLowerCase();
  const prefix = all.filter(item => item.name.toLowerCase().startsWith(q));
  const inside = q ? all.filter(item => !item.name.toLowerCase().startsWith(q) && item.name.toLowerCase().includes(q)) : [];
  return [...prefix, ...inside].slice(0, SLASH_LIMIT);
}

/** The `/` command menu and the `@` file menu of one conversation composer. */
export function useComposerMenus({ ready, prompt, setPrompt, composer, invoke, ayaCommands, skills, agent }: {
  ready: boolean;
  prompt: string;
  setPrompt: (value: string) => void;
  composer: RefObject<HTMLTextAreaElement | null>;
  invoke: GuiPaneInvoke;
  ayaCommands: readonly { name: string; description: string }[];
  /** Skills the agent invokes with `/` (Claude); empty when they use another sigil. */
  skills: readonly GuiSkill[];
  agent: string;
}) {
  const [skillsRevision, setSkillsRevision] = useState(0);
  const handleEvent = useCallback((event: GuiEvent) => { if (event.method === 'aya/skillsChanged') setSkillsRevision(n => n + 1); }, []);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [navigatedIn, setNavigatedIn] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [agentCommands, setAgentCommands] = useState<GuiSkill[]>([]);
  const [files, setFiles] = useState<{ list: string[]; at: number } | null>(null);
  const [placement, setPlacement] = useState<number | null>(null);
  const invokeRef = useRef(invoke);
  invokeRef.current = invoke;
  const loadingFiles = useRef(false);
  useEffect(() => { const el = composer.current; setCaret(el && el.value === prompt ? el.selectionStart : prompt.length); }, [prompt, composer]);
  useLayoutEffect(() => {
    const input = composer.current;
    if (!input || placement === null) return;
    input.focus(); input.setSelectionRange(placement, placement); setPlacement(null);
  }, [placement, composer]);
  useEffect(() => {
    if (!ready || agent !== 'claude') { setAgentCommands([]); return; }
    let live = true;
    void invokeRef.current('harness-commands').then(list => { if (live && Array.isArray(list)) setAgentCommands(list); }).catch(() => {});
    return () => { live = false; };
  }, [ready, agent, skillsRevision]);

  const at = Math.min(caret, prompt.length);
  const open = dismissed !== prompt;
  const slashQuery = open && prompt.startsWith('/') && !/\s/.test(prompt.slice(1)) ? prompt.slice(1) : null;
  const slash = slashQuery === null ? [] : slashEntries(slashQuery, ayaCommands, agentCommands, skills);
  const mention = open && slashQuery === null ? mentionQueryAt(prompt, at) : null;
  useEffect(() => {
    if (!mention || !ready || loadingFiles.current || (files && Date.now() - files.at < FILES_TTL_MS)) return;
    loadingFiles.current = true;
    void invokeRef.current('workspace-files').then(result => setFiles({ list: result.files, at: Date.now() })).catch(() => setFiles({ list: [], at: Date.now() })).finally(() => { loadingFiles.current = false; });
  }, [mention, ready, files]);
  const mentions = mention && files ? rankMentions(files.list, mention.query, MENTION_LIMIT) : [];
  const kind: 'slash' | 'mention' | null = slash.length ? 'slash' : mention ? 'mention' : null;
  const count = kind === 'slash' ? slash.length : mentions.length;
  const index = Math.min(active, Math.max(0, count - 1));
  useEffect(() => { setActive(0); }, [kind, slashQuery, mention?.query]);

  const place = (next: { prompt: string; caret: number }) => { setPrompt(next.prompt); setCaret(next.caret); setPlacement(next.caret); setActive(0); };
  const pickSlash = (entry: SlashEntry) => place({ prompt: `/${entry.name} `, caret: entry.name.length + 2 });
  const pickMention = (file: string) => { if (mention) place(insertMention(prompt, mention, file)); };
  const pick = (i: number) => { if (kind === 'slash') pickSlash(slash[i]); else if (kind === 'mention' && mentions[i]) pickMention(mentions[i]); };

  /** Returns true when the key was the menu's. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!kind || e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return false;
    if (e.key === 'Escape') { e.preventDefault(); setDismissed(prompt); return true; }
    if (!count) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setNavigatedIn(prompt); setActive((index + (e.key === 'ArrowDown' ? 1 : count - 1)) % count); return true; }
    // Tab completes; Enter picks only once the arrows were used, so a typed command still sends with Enter.
    if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey && navigatedIn === prompt)) { e.preventDefault(); pick(index); return true; }
    return false;
  };

  const listboxId = useId(), optionId = (i: number) => `${listboxId}-option-${i}`;
  useActiveOptionInView(kind && count ? optionId(index) : null);
  const menu = kind === 'slash'
    ? <div className="aya-gui-skills aya-gui-command-menu" id={listboxId} role="listbox" aria-label="Commands">
        {slash.map((entry, i) => <button type="button" role="option" id={optionId(i)} aria-selected={i === index} key={entry.name} title={entry.description} onMouseDown={e => e.preventDefault()} onClick={() => pickSlash(entry)}>
          <b>/{entry.name}</b>{entry.argumentHint && <i> {entry.argumentHint}</i>}<small>{entry.description}</small><em data-source={entry.source}>{SOURCE_LABEL[entry.source]}</em>
        </button>)}
      </div>
    : kind === 'mention'
      ? <div className="aya-gui-skills aya-gui-mention-menu" id={listboxId} role="listbox" aria-label="Files">
          {!files ? <small className="aya-gui-skills-empty">Listing files…</small>
            : mentions.length ? mentions.map((file, i) => {
              const slashAt = file.lastIndexOf('/');
              return <button type="button" role="option" id={optionId(i)} aria-selected={i === index} key={file} title={file} onMouseDown={e => e.preventDefault()} onClick={() => pickMention(file)}>
                <b>{file.slice(slashAt + 1)}</b><small>{slashAt > 0 ? file.slice(0, slashAt) : ''}</small>
              </button>;
            })
            : <small className="aya-gui-skills-empty">{files.list.length ? 'No matching file.' : 'No files found in this workspace.'}</small>}
        </div>
      : null;
  return {
    menu, onKeyDown, handleEvent,
    onCaret: (value: number) => setCaret(value),
    agentCommands,
    inputProps: menu ? { 'aria-controls': listboxId, 'aria-autocomplete': 'list' as const, ...(count ? { 'aria-activedescendant': optionId(index) } : {}) } : {},
  };
}
