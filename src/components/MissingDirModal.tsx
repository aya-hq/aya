import { useModalFocus } from './useModalFocus';
import { useRef, useState } from "react";
import { closeFromBackdropClick, markBackdropMouseDown } from "./modal-backdrop";

interface Props {
  projectName: string;
  directory: string;
  homeDir: string;
  /** Caller does the actual mkdir; this just notifies which choice was made. */
  onCreate: () => Promise<void>;
  onUseHome: () => void;
  onClose: () => void;
}

export function MissingDirModal({
  projectName,
  directory,
  homeDir,
  onCreate,
  onUseHome,
  onClose,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, onClose, { blocked: creating });

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    try {
      await onCreate();
    } catch (err) {
      // The raw IPC error goes to the console; the dialog names only the reason (the path is shown above it).
      console.error("Aya could not create the project folder:", err);
      const reason = /\bE[A-Z]+: ([^,]+)/.exec(String(err))?.[1];
      setError(`Aya could not create this folder${reason ? `: ${reason}` : ""}. Use home for now, or create it yourself and try again.`);
      setCreating(false);
    }
  };

  return (
    <div
      className="aya-modal-backdrop"
      onMouseDown={markBackdropMouseDown}
      onClick={(e) => { if (!creating) closeFromBackdropClick(e, onClose); }}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Directory not found" className="aya-modal" onClick={(e) => e.stopPropagation()}>
        <div className="aya-modal-title">Directory not found</div>
        <div className="aya-modal-hint">
          Project <strong>{projectName}</strong> points at a folder that
          doesn't exist.
        </div>
        <div className="aya-modal-hint aya-modal-hint--path">{directory}</div>

        <div className="aya-modal-hint" style={{ marginTop: 12 }}>
          Create the folder, or skip and let terminals for this project open in
          your home directory until it's there.
        </div>
        <div className="aya-modal-hint aya-modal-hint--path">{homeDir}</div>

        {error && (
          <div role="alert" className="aya-settings-errors" style={{ marginTop: 12 }}>
            {error}
          </div>
        )}

        <div className="aya-modal-actions">
          <button
            className="aya-modal-btn"
            onClick={onUseHome}
            disabled={creating}
          >
            Use home for now
          </button>
          <button
            className="aya-modal-btn aya-modal-btn--primary"
            onClick={handleCreate}
            disabled={creating}
          >
            {creating ? "Creating…" : "Create folder"}
          </button>
        </div>
      </div>
    </div>
  );
}
