import { useModalFocus } from './useModalFocus';
import { useEffect, useRef, useState } from "react";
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
  const createRef = useRef<HTMLButtonElement>(null);
  useModalFocus(dialogRef, onClose, { blocked: creating });
  // The button was disabled while it ran, so focus fell out of the dialog: a failure puts it back.
  useEffect(() => { if (error) createRef.current?.focus(); }, [error]);

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    try {
      await onCreate();
    } catch (err) {
      // The raw IPC error goes to the console; the dialog says only whether permission was the cause.
      console.error("Aya could not create the project folder:", err);
      const denied = /\b(EACCES|EPERM):/.test(String(err));
      setError(`${denied ? "Aya doesn't have permission to create this folder" : "Aya could not create this folder"}. Choose Use home for now, or create the folder in Finder and choose Create folder again.`);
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
            ref={createRef}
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
