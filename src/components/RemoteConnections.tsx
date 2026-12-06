import { useCallback, useEffect, useRef, useState } from "react";
import type { Preset } from "../types";
import type { RemoteConnection, RemoteProfilePreview } from "../../shared/ipc-types";
import "./remote-connections.css";

interface Props {
  target?: string;
  busy?: boolean;
  onConnect?: (target: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onProfilesSynced?: () => void;
}

export function RemoteConnections({ target, busy = false, onConnect, onBusyChange, onProfilesSynced }: Props) {
  const [connections, setConnections] = useState<RemoteConnection[]>([]);
  const [localTarget, setLocalTarget] = useState("");
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<RemoteProfilePreview[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const lifetime = useRef(0);
  const previewSequence = useRef(0);
  const sshTarget = (target ?? localTarget).trim();
  const connection = connections.find(c => c.sshTarget === sshTarget);
  const disabled = busy || working;

  const refresh = useCallback(async () => {
    const current = lifetime.current;
    const rows = await window.aya.listRemoteConnections();
    if (current === lifetime.current) setConnections(rows);
  }, []);
  useEffect(() => {
    const lifecycle = lifetime;
    void refresh().catch(e => setError(String(e)));
    void window.aya.listPresets().then(rows => setPresets(rows.filter(p =>
      p.agent === "claude" || p.agent === "codex" || /(?:^|\s)(?:\S*\/)?(?:claude|codex)(?:\s|$)/.test(p.command)))).catch(e => setError(String(e)));
    return () => { lifecycle.current++; };
  }, [refresh]);
  useEffect(() => { setMessage(null); setError(null); setPreview([]); setSelected([]); }, [sshTarget]);
  useEffect(() => {
    const sequenceRef = previewSequence;
    const sequence = ++previewSequence.current;
    setPreview([]);
    if (!selected.length) { setPreviewing(false); return; }
    setPreviewing(true);
    const timer = window.setTimeout(() => {
      void window.aya.previewRemoteProfiles(selected).then(result => {
        if (sequence === previewSequence.current) { setPreview(result); setError(null); }
      }).catch(e => { if (sequence === previewSequence.current) setError(e instanceof Error ? e.message : String(e)); })
        .finally(() => { if (sequence === previewSequence.current) setPreviewing(false); });
    }, 150);
    return () => { window.clearTimeout(timer); sequenceRef.current++; };
  }, [selected]);

  const perform = async (action: () => Promise<void>) => {
    if (disabled) return;
    const current = lifetime.current;
    setWorking(true); onBusyChange?.(true); setError(null); setMessage(null);
    try { await action(); }
    catch (e) { if (current === lifetime.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (current === lifetime.current) setWorking(false); onBusyChange?.(false); }
  };
  const prepare = () => perform(async () => {
    const result = await window.aya.installRemoteRuntime(sshTarget);
    await refresh();
    setMessage(result.message);
    setProfilesOpen(true);
    onConnect?.(sshTarget);
  });

  return <section className="aya-remote-connections" aria-label="SSH environments" data-testid="remote-connections">
    {target === undefined && <>
      <div className="aya-settings-section-title">SSH environments</div>
      <p className="aya-modal-hint">Run agents on a Linux machine and return to their sessions after closing your laptop.</p>
      <label className="aya-modal-label">SSH alias or user@host
        <input className="aya-modal-input" value={localTarget} onChange={e => setLocalTarget(e.target.value)} placeholder="devbox" disabled={disabled} spellCheck={false} />
      </label>
    </>}
    {connections.length > 0 && <div className="aya-remote-saved-list" aria-label="Saved SSH connections">
      {connections.map(c => <div className="aya-remote-saved-row" key={c.sshTarget}>
        <button type="button" className="aya-remote-saved-connect" disabled={disabled} title={`Connect to ${c.sshTarget}`} onClick={() => {
          if (target === undefined) setLocalTarget(c.sshTarget);
          if (onConnect) onConnect(c.sshTarget);
          else void perform(async () => {
            const health = await window.aya.checkRemoteHealth(c.sshTarget);
            if (!health.ok) throw new Error(health.checks.find(check => !check.ok)?.message ?? "Connection failed.");
            setMessage(`Connected to ${health.host?.name ?? c.label}. Open its saved project to reattach to your terminals.`);
          });
        }}>
          <span className="material-symbols-outlined" aria-hidden="true">dns</span>
          <span><strong>{c.label}</strong><small>{c.sshTarget} · {c.mode === "managed" ? "Persistent runtime" : "Existing Aya host"}</small></span>
        </button>
        <button type="button" className="aya-modal-btn" disabled={disabled} aria-label={`Forget ${c.sshTarget}`} title="Forget this connection. Remote sessions keep running." onClick={() => void perform(async () => {
          await window.aya.forgetRemoteConnection(c.sshTarget); await refresh();
          setMessage("Connection forgotten. Remote sessions keep running; saved projects are unchanged.");
        })}>Forget</button>
      </div>)}
    </div>}
    {sshTarget && <>
      <div className="aya-remote-setup-actions">
        <button type="button" className="aya-modal-btn" onClick={() => void prepare()} disabled={disabled}>
          {working ? "Working on host…" : connection?.mode === "managed" ? "Check / update runtime" : "Prepare machine"}
        </button>
        {connection?.mode === "managed" && <button type="button" className="aya-modal-btn" disabled={disabled} onClick={() => setProfilesOpen(open => !open)} aria-expanded={profilesOpen}>My agent configuration</button>}
      </div>
      <p className="aya-modal-hint">Preparation installs Aya’s private runtime and enables persistent user services. The host needs Linux, Node.js 24 or 26 and a C compiler. Existing agent configuration stays separate.</p>
    </>}
    {profilesOpen && connection?.mode === "managed" && <div className="aya-remote-profile-picker">
      <strong>Use my local agent configuration</strong>
      <p className="aya-modal-hint">Select the presets to copy. Settings, instructions and skills are synced into Aya’s own directory. Login, history, hooks and MCP are kept separate.</p>
      {presets.length === 0 && <p className="aya-modal-hint">Add a Claude or Codex preset in Settings first.</p>}
      {presets.map(p => <label className="aya-remote-profile-choice" key={p.id}>
        <input type="checkbox" checked={selected.includes(p.id)} disabled={disabled} onChange={e => setSelected(ids => e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />{p.name}
      </label>)}
      {previewing && <p className="aya-modal-hint" role="status">Checking configuration…</p>}
      {preview.map(p => <details className="aya-remote-profile-preview" key={p.presetId}>
        <summary>{p.name} · {p.files.length} files · {p.revision.slice(0, 8)}</summary>
        <ul>{p.warnings.map(w => <li key={w}>{w}</li>)}</ul>
        <div className="aya-modal-hint">Skills and scripts are copied as authored. Review them if they contain machine-specific paths or secrets.</div>
        <ul>{p.files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
      </details>)}
      {preview.length > 0 && <p className="aya-modal-hint">Hooks, MCP and credentials are excluded. Existing terminals keep their current configuration.</p>}
      <button type="button" className="aya-modal-btn aya-modal-btn--primary" disabled={disabled || previewing || !preview.length || preview.length !== selected.length} onClick={() => void perform(async () => {
        const result = await window.aya.syncRemoteProfiles(sshTarget, selected);
        setMessage(`${result.profiles.length} profiles synced. Open a “synced” agent terminal and sign in there. Login is remembered for that configuration revision.`);
        onProfilesSynced?.();
      })}>{working ? "Synchronizing…" : "Sync selected profiles"}</button>
    </div>}
    {message && <p className="aya-remote-setup-message" role="status">{message}</p>}
    {error && <p className="aya-modal-error" role="alert">{error}</p>}
  </section>;
}
