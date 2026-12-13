import { useEffect, useMemo, useRef, useState } from "react";
import type { CheckoutBranch } from "../../shared/ipc-types";
import { useCheckoutBranches } from "../hooks/useCheckoutBranches";
import { attentionKinds, branchLabel, isExpanded, parseExpanded } from "../project-tree";
import { compactDir } from "../project-path";
import { PROJECT_TREE_EXPANDED_STORAGE_KEY } from "../storage-keys";
import { getPreset, type Preset, type ProjectConfig, type TerminalState } from "../types";
import { dotKind, TerminalStatusDot } from "./TerminalStatusDot";

/** The "tree" layout's left column: every open project expands in place into its terminals. A terminal on another
 *  branch than its repository's default one carries that branch; a collapsed project shows its terminals that are at
 *  work or want attention. Pointing at a row never changes its size. */
export function ProjectTree({
  projects, activeProjectId, activeTerminalId, terminals, presets, terminalSummaries, terminalCwds, homeDir, recentlyActiveIds,
  onFocusTerminal, onCloseTerminal, onCloseProject, onRenameTerminal, onRenameProject, onProjectMenu, onTerminalMenu, onNewTerminal,
}: {
  projects: readonly ProjectConfig[];
  activeProjectId: string | null;
  activeTerminalId: string | null;
  /** Every open project's terminals. */
  terminals: readonly TerminalState[];
  presets: readonly Preset[];
  terminalSummaries: Readonly<Record<string, string>>;
  /** Live working directories (the active project's, as the shell reports them). */
  terminalCwds: Readonly<Record<string, string>>;
  homeDir: string;
  recentlyActiveIds: ReadonlySet<string>;
  onFocusTerminal: (slug: string, id: string) => void;
  onCloseTerminal: (id: string) => void;
  onCloseProject: (slug: string) => void;
  onRenameTerminal: (id: string, name: string) => void;
  onRenameProject: (slug: string, name: string) => void;
  onProjectMenu: (slug: string, opener: HTMLElement, x: number, y: number) => void;
  onTerminalMenu: (terminal: TerminalState, opener: HTMLElement, x: number, y: number, onRename: (t: TerminalState) => void) => void;
  onNewTerminal: (slug: string, anchor: HTMLElement) => void;
}) {
  const [expanded, setExpanded] = useState<string[]>(() => { try { return parseExpanded(localStorage.getItem(PROJECT_TREE_EXPANDED_STORAGE_KEY)); } catch { return []; } });
  const save = (next: string[]) => { setExpanded(next); try { localStorage.setItem(PROJECT_TREE_EXPANDED_STORAGE_KEY, JSON.stringify(next)); } catch { /* lasts until reload */ } };
  // A terminal selected elsewhere (a notification, search, a new project) is revealed once: its project opens when it
  // becomes active. Collapsing it afterwards is the user's to do, and it stays collapsed.
  useEffect(() => { if (activeProjectId && !expanded.includes(activeProjectId)) save([...expanded, activeProjectId]); }, [activeProjectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (slug: string) => save(isExpanded(slug, expanded) ? expanded.filter(s => s !== slug) : [...expanded, slug]);

  const byProject = useMemo(() => {
    const map = new Map<string, TerminalState[]>();
    for (const terminal of terminals) map.set(terminal.projectSlug, [...(map.get(terminal.projectSlug) ?? []), terminal]);
    return map;
  }, [terminals]);
  const cwdOf = (terminal: TerminalState) => terminalCwds[terminal.id] ?? terminal.cwd;
  const localCwds = useMemo(() => terminals.filter(t => !t.remoteHost && !projects.find(p => p.slug === t.projectSlug)?.remote).map(cwdOf).filter(Boolean), [terminals, terminalCwds, projects]); // eslint-disable-line react-hooks/exhaustive-deps
  const branches = useCheckoutBranches(localCwds, true);

  const [renaming, setRenaming] = useState<{ kind: "project" | "terminal"; id: string; draft: string } | null>(null);
  const startTerminalRename = (terminal: TerminalState) =>
    setRenaming({ kind: "terminal", id: terminal.id, draft: terminal.name });
  const renameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { renameInput.current?.select(); }, [renaming?.id]);
  const commitRename = () => {
    if (!renaming) return;
    const name = renaming.draft.trim();
    if (name) (renaming.kind === "project" ? onRenameProject : onRenameTerminal)(renaming.id, name);
    setRenaming(null);
  };
  const renameField = (label: string) => <input ref={renameInput} className="aya-tab-rename aya-tree-rename" aria-label={label} value={renaming?.draft ?? ""} autoFocus
    onChange={e => setRenaming(r => r && { ...r, draft: e.target.value })} onClick={e => e.stopPropagation()} onBlur={commitRename}
    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commitRename(); } else if (e.key === "Escape") { e.preventDefault(); setRenaming(null); } e.stopPropagation(); }} />;

  return <div className="aya-tree" role="tree" aria-label="Projects and terminals">
    {projects.map(project => {
      const open = isExpanded(project.slug, expanded);
      const list = byProject.get(project.slug) ?? [];
      const busy = attentionKinds(list.map(dotKind));
      const path = project.remote ? `${project.remote.label}:${project.remote.directory}` : compactDir(project.directory, homeDir);
      const active = project.slug === activeProjectId;
      return <div key={project.slug} className={`aya-tree-project${open ? " aya-tree-project--open" : ""}${active ? " aya-tree-project--active" : ""}`} role="treeitem" aria-expanded={open} aria-selected={active} data-project-slug={project.slug}>
        <div className="aya-tree-prow" data-testid="tree-project" tabIndex={0} title={`${project.name} — ${path}`}
          onClick={() => toggle(project.slug)}
          onKeyDown={e => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(project.slug); }
            else if (e.key === "ArrowRight" && !open) { e.preventDefault(); toggle(project.slug); }
            else if (e.key === "ArrowLeft" && open) { e.preventDefault(); toggle(project.slug); }
          }}
          onContextMenu={e => { if (project.remote) return; e.preventDefault(); onProjectMenu(project.slug, e.currentTarget, e.clientX, e.clientY); }}>
          <button type="button" className="aya-tree-chevron" aria-label={`${open ? "Collapse" : "Expand"} ${project.name}`} tabIndex={-1}
            onClick={e => { e.stopPropagation(); toggle(project.slug); }}>
            <span aria-hidden="true">chevron_right</span>
          </button>
          {renaming?.kind === "project" && renaming.id === project.slug ? renameField(`Rename project ${project.name}`)
            : <span className="aya-tree-pname" onDoubleClick={e => { e.stopPropagation(); setRenaming({ kind: "project", id: project.slug, draft: project.name }); }}>
                {project.remote && <span className="aya-tree-remote" title={`Remote: ${project.remote.label}`}>⇄</span>}{project.name}
              </span>}
          <span className="aya-tree-pend">
            <span className="aya-tree-pmeta" aria-hidden={open}>
              {!open && busy.map((kind, i) => <span key={i} className={`aya-sidebar-statusdot aya-sidebar-statusdot--${kind}`} />)}
              <span className="aya-tree-count" aria-label={`${list.length} ${list.length === 1 ? "terminal" : "terminals"}`}>{list.length}</span>
            </span>
            <span className="aya-tree-pact">
              <button type="button" title={`New terminal in ${project.name}`} aria-label={`New terminal in ${project.name}`} onClick={e => { e.stopPropagation(); onNewTerminal(project.slug, e.currentTarget); }}><span aria-hidden="true">add</span></button>
              {project.remote
                ? <button type="button" title={`Close project ${project.name}`} aria-label={`Close project ${project.name}`} onClick={e => { e.stopPropagation(); onCloseProject(project.slug); }}><span aria-hidden="true">close</span></button>
                : <button type="button" title={`More actions for ${project.name}`} aria-label={`More actions for ${project.name}`} onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onProjectMenu(project.slug, e.currentTarget, r.left, r.bottom + 4); }}><span aria-hidden="true">more_horiz</span></button>}
            </span>
          </span>
        </div>
        {open && <div className="aya-tree-terms" role="group" aria-label={`Terminals in ${project.name}`}>
          {list.map(terminal => {
            const preset = getPreset(presets as Preset[], terminal.presetId);
            const label = branchLabel(branches[cwdOf(terminal)] as CheckoutBranch | undefined);
            const summary = terminalSummaries[terminal.id]?.trim();
            const selected = terminal.id === activeTerminalId && active;
            return <div key={terminal.id} role="treeitem" aria-selected={selected} tabIndex={0} data-testid="tree-terminal" data-terminal-id={terminal.id} data-terminal-name={terminal.name}
              className={`aya-tree-trow${selected ? " aya-tree-trow--active" : ""}`}
              title={`${terminal.name} — ${cwdOf(terminal)}${summary ? ` · ${summary}` : ""}`}
              onClick={() => onFocusTerminal(project.slug, terminal.id)}
              onKeyDown={e => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onFocusTerminal(project.slug, terminal.id); }
                else if (e.key === "Delete") { e.preventDefault(); onCloseTerminal(terminal.id); }
              }}
              onContextMenu={e => { e.preventDefault(); onTerminalMenu(terminal, e.currentTarget, e.clientX, e.clientY, startTerminalRename); }}>
              <span className="aya-tree-ticon" style={preset.color ? { color: preset.color } : undefined}>{preset.icon}</span>
              <span className="aya-tree-tmain">
                {renaming?.kind === "terminal" && renaming.id === terminal.id ? renameField(`Rename terminal ${terminal.name}`)
                  : <span className="aya-tree-tname" onDoubleClick={e => { e.stopPropagation(); startTerminalRename(terminal); }}>{terminal.name}</span>}
                {(label || summary) && <span className="aya-tree-tsub">
                  {label && <span className={`aya-tree-branch${label.detached ? " aya-tree-branch--detached" : ""}`} title={label.title} data-testid="tree-branch">
                    <span aria-hidden="true" className="aya-tree-branch-glyph">{label.worktree ? "⑂" : "⎇"}</span>{label.text}
                  </span>}
                  {summary && <span className="aya-tree-summary">{summary}</span>}
                </span>}
              </span>
              <span className="aya-tree-slot">
                {terminal.bell && <span className="aya-bell aya-bell--alert" />}
                <TerminalStatusDot terminal={terminal} recentlyActive={recentlyActiveIds.has(terminal.id)} />
                <button type="button" className="aya-tree-close" title={`Close terminal ${terminal.name}`} aria-label={`Close terminal ${terminal.name}`}
                  onClick={e => { e.stopPropagation(); onCloseTerminal(terminal.id); }}>
                  <span aria-hidden="true">close</span>
                </button>
              </span>
            </div>;
          })}
          <button type="button" className="aya-tree-add" onClick={e => onNewTerminal(project.slug, e.currentTarget)}><span aria-hidden="true">add</span> New terminal</button>
        </div>}
      </div>;
    })}
  </div>;
}
