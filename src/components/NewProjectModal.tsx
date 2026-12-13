import { useEffect,useRef,useState } from "react";
import type {
	RemoteDirectoryListing,
	RemoteHealthResult,
	RemoteProjectCreateResult,
} from "../types";
import { closeFromBackdropClick,markBackdropMouseDown } from "./modal-backdrop";
import { useModalFocus } from './useModalFocus';
import { githubProjectName } from "../../shared/github-project.cjs";
import { RemoteConnections } from "./RemoteConnections";

interface Props {
  defaultDirectory?: string;
  lockDirectory?: boolean;
  title?: string;
  hint?: string;
  pathHint?: string;
  onPickDirectory?: () => Promise<string | null>;
  onCompletePath?: (pathPrefix: string) => Promise<string[]>;
  onDirectoryExists?: (directory: string) => Promise<boolean>;
  onCreateDirectory?: (directory: string) => Promise<void>;
  onListRemoteDirectory?: (
    sshTarget: string,
    directory?: string,
  ) => Promise<RemoteDirectoryListing>;
  onCreateRemoteProject?: (
    sshTarget: string,
    directory: string,
    name?: string,
  ) => Promise<RemoteProjectCreateResult>;
  onCreateRemoteDirectory?: (
    sshTarget: string,
    directory: string,
  ) => Promise<string>;
  onCheckRemoteHealth?: (sshTarget: string) => Promise<RemoteHealthResult>;
  onSubmitRemote?: (
    result: RemoteProjectCreateResult,
    sshTarget: string,
  ) => Promise<void> | void;
  onSubmit: (directory: string) => Promise<void> | void;
  onCancel: () => void;
}

type DirectoryStatus = "unknown" | "checking" | "exists" | "missing";
const DIRECTORY_CHECK_DEBOUNCE_MS = 500;
const URL_PREFIX = /^(?:[a-z][a-z\d+.-]*:\/\/|git@github\.com:)/i;
// How many of a remote host's recent projects the modal offers.
const REMOTE_RECENT_LIMIT = 6;

function basename(p: string): string {
  const parts = p.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || "project";
}

function parentDir(p: string): string | null {
  const clean = p.replace(/\/+$/, "");
  if (!clean || clean === "/" || clean === "~") return null;
  if (clean.startsWith("~/") && !clean.slice(2).includes("/")) return "~";
  const idx = clean.lastIndexOf("/");
  if (idx <= 0) return clean.startsWith("/") ? "/" : null;
  return clean.slice(0, idx);
}

export function NewProjectModal({
  defaultDirectory = "~/",
  lockDirectory = false,
  title = "Open project",
  hint = "Type a project directory, or browse for one.",
  pathHint,
  onPickDirectory,
  onCompletePath,
  onDirectoryExists,
  onCreateDirectory,
  onListRemoteDirectory,
  onCreateRemoteProject,
  onCreateRemoteDirectory,
  onCheckRemoteHealth,
  onSubmitRemote,
  onSubmit,
  onCancel,
}: Props) {
  const canUseRemote =
    !lockDirectory &&
    !!onListRemoteDirectory &&
    !!onCreateRemoteProject &&
    !!onSubmitRemote;
  const [remoteVisible, setRemoteVisible] = useState(false);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [directory, setDirectory] = useState(defaultDirectory || "~/");
  const [cloneParent, setCloneParent] = useState("~/Projects");
  const [cloning, setCloning] = useState(false);
  const canClone = !!window.aya.cloneGitHub && !!window.aya.cancelGitHubClone;
  const isUrl = !lockDirectory && URL_PREFIX.test(directory.trim());
  const repoName = isUrl && canClone ? githubProjectName(directory.trim()) : null;
  const clonePath = repoName ? cloneParent.replace(/\/+$/, "") + "/" + repoName : "";
  const [sshTarget, setSshTarget] = useState("");
  const [remotePath, setRemotePath] = useState("");
  const [remoteNewFolder, setRemoteNewFolder] = useState("");
  const [remoteListing, setRemoteListing] =
    useState<RemoteDirectoryListing | null>(null);
  const [remoteHealth, setRemoteHealth] = useState<RemoteHealthResult | null>(
    null,
  );
  const [remoteHealthLoading, setRemoteHealthLoading] = useState(false);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteSetupBusy, setRemoteSetupBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [directoryStatus, setDirectoryStatus] =
    useState<DirectoryStatus>("unknown");
  const cloneError = !isUrl ? null
    : !canClone ? "Clone repositories in the desktop app."
    : !repoName ? "Enter a GitHub repository URL such as https://github.com/owner/repo."
    : directoryStatus === "exists" ? "Folder already exists. Use Browse to choose another parent folder."
    : null;
  const formError = remoteVisible || cloning ? error : cloneError ?? error;
  const directoryRef = useRef<HTMLInputElement>(null);
  const directoryCheckRef = useRef(0);
  const [directoryEdited, setDirectoryEdited] = useState(false);
  const noMatchSourceRef = useRef<string | null>(null);
  const completionRef = useRef<{
    source: string;
    matches: string[];
    index: number;
    applied: string;
  } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (cloning) cancelRef.current?.focus();
  }, [cloning]);

  const cancel = () => {
    if (cloning) void window.aya.cancelGitHubClone?.();
    else onCancel();
  };
  useModalFocus(dialogRef, cancel, { blocked: (submitting && !cloning) || remoteSetupBusy });

  useEffect(() => {
    const input = directoryRef.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, [remoteVisible]);

  const setDirectoryAndMaybeName = (next: string) => {
    setDirectory(next);
    setDirectoryEdited(true);
    setError(null);
    setDirectoryStatus("unknown");
    completionRef.current = null;
    noMatchSourceRef.current = null;
  };

  const setRemoteTarget = (next: string) => {
    setSshTarget(next);
    setRemoteListing(null);
    setRemoteHealth(null);
    setRemoteConnected(false);
    setRemotePath("");
    setError(null);
  };

  const checkRemote = async () => {
    if (!onCheckRemoteHealth || remoteHealthLoading || submitting) return;
    const target = sshTarget.trim();
    if (!target) {
      setError("Remote host is required.");
      return;
    }
    setRemoteHealthLoading(true);
    setError(null);
    try {
      setRemoteHealth(await onCheckRemoteHealth(target));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemoteHealthLoading(false);
    }
  };

  const listRemote = async (nextPath?: string, targetOverride?: string) => {
    if (!onListRemoteDirectory || remoteLoading || submitting) return;
    const target = (targetOverride ?? sshTarget).trim();
    if (targetOverride && target !== sshTarget.trim()) setRemoteTarget(target);
    if (!target) {
      setError("Remote host is required.");
      return;
    }
    setRemoteLoading(true);
    setError(null);
    try {
      const listing = await onListRemoteDirectory(
        target,
        (nextPath ?? remotePath.trim()) || undefined,
      );
      setRemoteListing(listing);
      setRemotePath(listing.path);
      setRemoteConnected(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemoteLoading(false);
    }
  };

  const createRemoteFolder = async () => {
    if (
      !onCreateRemoteDirectory ||
      !onListRemoteDirectory ||
      remoteLoading ||
      submitting ||
      !remoteListing
    ) {
      return;
    }
    const name = remoteNewFolder.trim();
    const target = sshTarget.trim();
    if (!name || !target) return;
    if (name.includes("/")) {
      setError("Folder name cannot contain '/'.");
      return;
    }
    const nextPath = `${remoteListing.path.replace(/\/+$/, "")}/${name}`;
    setRemoteLoading(true);
    setError(null);
    try {
      const createdPath = await onCreateRemoteDirectory(target, nextPath);
      setRemoteNewFolder("");
      const listing = await onListRemoteDirectory(target, createdPath);
      setRemoteListing(listing);
      setRemotePath(listing.path);
      setRemoteConnected(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemoteLoading(false);
    }
  };

  const openRemoteProject = (directory: string) => {
    setRemotePath(directory);
    void listRemote(directory);
  };

  useEffect(() => {
    if (lockDirectory || !onDirectoryExists) return;
    const current = isUrl ? clonePath : directory.trim();
    const token = directoryCheckRef.current + 1;
    directoryCheckRef.current = token;
    if (!current || cloning) {
      setDirectoryStatus("unknown");
      return;
    }
    const timer = window.setTimeout(() => {
      if (directoryCheckRef.current === token) {
        setDirectoryStatus("checking");
      }
      void onDirectoryExists(current)
        .then((exists) => {
          if (directoryCheckRef.current === token) {
            setDirectoryStatus(exists ? "exists" : "missing");
          }
        })
        .catch(() => {
          if (directoryCheckRef.current === token) {
            setDirectoryStatus("unknown");
          }
        });
    }, DIRECTORY_CHECK_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [directory, isUrl, clonePath, cloning, lockDirectory, onDirectoryExists]);

  const pickDirectory = async () => {
    if (!onPickDirectory || submitting) return;
    const picked = await onPickDirectory();
    if (!picked) return;
    if (isUrl) {
      setCloneParent(picked);
      setError(null);
      if (picked !== cloneParent) setDirectoryStatus("unknown");
    } else setDirectoryAndMaybeName(picked);
  };

  const completeDirectory = async () => {
    if (!onCompletePath || submitting) return;
    const current = directory.trim() || "~/";
    const previous = completionRef.current;
    const isCycling = previous && previous.applied === current;
    const source = isCycling ? previous.source : current;
    const matches = isCycling
      ? previous.matches
      : await onCompletePath(source);
    if (directoryRef.current?.value.trim() !== directory.trim()) return;
    if (matches.length === 0) {
      setError("No matching directories.");
      completionRef.current = null;
      noMatchSourceRef.current = current;
      return;
    }
    noMatchSourceRef.current = null;
    const index = isCycling ? (previous.index + 1) % matches.length : 0;
    const applied = matches[index];
    completionRef.current = { source, matches, index, applied };
    setDirectory(applied);
    setError(null);
  };

  const submit = async () => {
    if (submitting) return;
    if (remoteVisible) {
      if (!onCreateRemoteProject || !onSubmitRemote) return;
      const target = sshTarget.trim();
      const d = remotePath.trim();
      if (!target || !d) return;
      setSubmitting(true);
      setError(null);
      try {
        const result = await onCreateRemoteProject(target, d, basename(d));
        await onSubmitRemote(result, target);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const d = directory.trim();
    if (!d || cloneError) return;
    setSubmitting(true);
    setError(null);
    try {
      if (isUrl) {
        if (!window.aya.cloneGitHub) return;
        setCloning(true);
        const cloned = await window.aya.cloneGitHub(d, cloneParent);
        setCloning(false);
        if (!cloned) { onCancel(); return; }
        setDirectoryAndMaybeName(cloned);
        await onSubmit(cloned);
        return;
      }
      let status = directoryStatus;
      if (onDirectoryExists) {
        const exists = await onDirectoryExists(d);
        status = exists ? "exists" : "missing";
        setDirectoryStatus(status);
      }
      if (status === "missing" && onCreateDirectory) {
        await onCreateDirectory(d);
      }
      await onSubmit(d);
    } catch (err) {
      setCloning(false);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="aya-modal-backdrop"
      onMouseDown={markBackdropMouseDown}
      onClick={
        submitting || remoteSetupBusy ? undefined : (e) => closeFromBackdropClick(e, onCancel)
      }
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} className={canClone && !remoteVisible && !lockDirectory ? "aya-modal aya-modal--project" : "aya-modal"} onClick={(e) => e.stopPropagation()}>
        <div className="aya-modal-title">{title}</div>
        {hint && <div className="aya-modal-hint">{hint}</div>}
        {pathHint && (
          <div className="aya-modal-hint aya-modal-hint--path">{pathHint}</div>
        )}

        {!remoteVisible && !lockDirectory && (
          <>
            <label className="aya-modal-label" htmlFor="project-directory">{canClone ? "Directory or GitHub URL" : "Directory"}</label>
            <div className="aya-modal-input-row">
              <input
                id="project-directory"
                ref={directoryRef}
                onPaste={e => {
                  const value = e.clipboardData.getData("text").trim();
                  if (URL_PREFIX.test(value)) {
                    e.preventDefault();
                    setDirectoryAndMaybeName(value);
                  }
                }}
                className="aya-modal-input"
                value={directory}
                onChange={(e) => setDirectoryAndMaybeName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    void submit();
                  } else if (
                    e.key === "Tab" &&
                    !e.shiftKey &&
                    !isUrl && onCompletePath &&
                    (directoryEdited || completionRef.current !== null) &&
                    noMatchSourceRef.current !== (directory.trim() || "~/")
                  ) {
                    e.preventDefault();
                    void completeDirectory();
                  }
                }}
                placeholder="~/code/project"
                disabled={submitting}
                spellCheck={false}
              />
              {onPickDirectory && (
                <button
                  className="aya-modal-btn"
                  onClick={pickDirectory}
                  disabled={submitting}
                >
                  Browse
                </button>
              )}
              {canUseRemote && (
                <button
                  className="aya-modal-btn"
                  onClick={() => {
                    setRemoteVisible(true);
                    setError(null);
                  }}
                  disabled={submitting}
                >
                  Remote
                </button>
              )}
            </div>
            {clonePath && <div role="status" className="aya-modal-hint aya-modal-hint--path">
              {cloning ? "Cloning into" : "Clone into"} {clonePath}
            </div>}
            {cloning && <progress aria-label="Cloning repository" style={{ width: "100%" }} />}
          </>
        )}

        {remoteVisible && canUseRemote && (
          <div className="aya-remote-picker">
            <RemoteConnections target={sshTarget} busy={submitting || remoteLoading} onBusyChange={setRemoteSetupBusy}
              onConnect={target => void listRemote(undefined, target)} onProfilesSynced={() => void listRemote(remotePath)} />
            <label className="aya-modal-label">Remote host</label>
            <div className="aya-modal-input-row">
              <input
                className="aya-modal-input"
                value={sshTarget}
                onChange={(e) => setRemoteTarget(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void listRemote();
                }}
                placeholder="user@host"
                disabled={submitting || remoteLoading || remoteSetupBusy}
                spellCheck={false}
              />
              {remoteConnected ? (
                <button
                  className="aya-modal-btn"
                  onClick={() => {
                    setRemoteVisible(false);
                    setRemoteConnected(false);
                    setRemoteListing(null);
                    setRemoteHealth(null);
                    setRemotePath("");
                    setError(null);
                  }}
                  disabled={submitting || remoteLoading || remoteSetupBusy}
                >
                  Disconnect
                </button>
              ) : (
                <button
                  className="aya-modal-btn"
                  onClick={() => void listRemote()}
                  disabled={submitting || remoteLoading || remoteSetupBusy || !sshTarget.trim()}
                >
                  {remoteLoading ? "Connecting..." : "Connect"}
                </button>
              )}
              {onCheckRemoteHealth && (
                <button
                  className="aya-modal-btn"
                  onClick={() => void checkRemote()}
                  disabled={
                    submitting ||
                    remoteLoading ||
                    remoteHealthLoading ||
                    remoteSetupBusy ||
                    !sshTarget.trim()
                  }
                >
                  {remoteHealthLoading ? "Checking..." : "Check"}
                </button>
              )}
              {!remoteConnected && (
                <button
                  className="aya-modal-btn"
                  type="button"
                  onClick={() => {
                    setRemoteVisible(false);
                    setRemoteHealth(null);
                    setError(null);
                  }}
                  disabled={submitting || remoteLoading || remoteSetupBusy}
                >
                  Local directory
                </button>
              )}
            </div>
            <div className="aya-modal-hint aya-remote-help">
              Connect to an existing Aya host, or prepare a Linux machine with a persistent runtime. Closing your laptop detaches the view; the host keeps the session.
            </div>
            {remoteHealth && (
              <div
                className={`aya-remote-health ${
                  remoteHealth.ok ? "aya-remote-health--ok" : "aya-remote-health--error"
                }`}
              >
                <div className="aya-remote-health-title">
                  {remoteHealth.ok ? "Remote ready" : "Remote check failed"}
                </div>
                {remoteHealth.host && (
                  <div className="aya-remote-health-meta">
                    {remoteHealth.host.name} · {remoteHealth.presetsCount ?? 0} presets
                  </div>
                )}
                <div className="aya-remote-health-steps">
                  {remoteHealth.checks.map((check) => (
                    <div
                      key={check.stage}
                      className={`aya-remote-health-step ${
                        check.ok
                          ? "aya-remote-health-step--ok"
                          : "aya-remote-health-step--error"
                      }`}
                    >
                      <span>{check.stage}</span>
                      <p>{check.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {remoteListing && (
              <div className="aya-remote-browser">
                <div className="aya-remote-browser-header">
                  <span>{remoteListing.host.name}</span>
                  <code>{remoteListing.path}</code>
                </div>
                {remoteListing.recentProjects.length > 0 && (
                  <div className="aya-remote-recent">
                    <div className="aya-remote-section-title">
                      Recent projects on {remoteListing.host.name}
                    </div>
                    <div className="aya-remote-recent-list">
                      {remoteListing.recentProjects.slice(0, REMOTE_RECENT_LIMIT).map((project) => (
                        <button
                          key={project.slug}
                          className="aya-remote-project-row"
                          onClick={() => openRemoteProject(project.directory)}
                          disabled={submitting || remoteLoading}
                        >
                          <span className="aya-remote-project-name">
                            {project.name}
                          </span>
                          <code>{project.directory}</code>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="aya-remote-browser-list">
                  {parentDir(remoteListing.path) && (
                    <button
                      className="aya-remote-browser-row"
                      onClick={() =>
                        void listRemote(parentDir(remoteListing.path) ?? undefined)
                      }
                      disabled={submitting || remoteLoading}
                    >
                      <span className="aya-remote-browser-icon">..</span>
                      <span className="aya-remote-browser-name">
                        Parent directory
                      </span>
                    </button>
                  )}
                  {remoteListing.entries.length === 0 ? (
                    <div className="aya-remote-browser-empty">No directories</div>
                  ) : (
                    remoteListing.entries.map((entry) => (
                      <button
                        key={entry.path}
                        className="aya-remote-browser-row"
                        onClick={() => void listRemote(entry.path)}
                        disabled={submitting || remoteLoading}
                      >
                        <span className="aya-remote-browser-icon">dir</span>
                        <span className="aya-remote-browser-name">
                          {entry.name}
                        </span>
                      </button>
                    ))
                  )}
                </div>
                <div className="aya-remote-create">
                  <input
                    className="aya-modal-input"
                    value={remoteNewFolder}
                    onChange={(e) => {
                      setRemoteNewFolder(e.target.value);
                      setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void createRemoteFolder();
                    }}
                    placeholder="New folder"
                    disabled={submitting || remoteLoading}
                    spellCheck={false}
                  />
                  <button
                    className="aya-modal-btn"
                    onClick={() => void createRemoteFolder()}
                    disabled={
                      submitting || remoteLoading || !remoteNewFolder.trim()
                    }
                  >
                    Create
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {formError && <div className="aya-modal-error" role="alert">{formError}</div>}
        <div className="aya-modal-actions">
          <button
            className="aya-modal-btn"
            ref={cancelRef}
            onClick={cancel}
            disabled={(submitting && !cloning) || remoteSetupBusy}
          >
            Cancel
          </button>
          <button
            className="aya-modal-btn aya-modal-btn--primary"
            onClick={submit}
            disabled={
              submitting ||
              remoteSetupBusy ||
              (remoteVisible
                ? !sshTarget.trim() || !remotePath.trim() || remoteLoading
                : !!cloneError || !directory.trim() ||
                  directoryStatus === "checking" ||
                  (directoryStatus === "missing" && !onCreateDirectory))
            }
          >
            {remoteVisible
              ? submitting
                ? "Adding..."
                : "Open remote"
              : isUrl ? (cloning ? "Cloning…" : "Clone & Open")
              : submitting
                ? directoryStatus === "missing"
                  ? "Creating..."
                  : "Opening..."
                : directoryStatus === "missing" && onCreateDirectory
                  ? "Create folder"
                  : "Open"}
          </button>
        </div>
      </div>
    </div>
  );
}
