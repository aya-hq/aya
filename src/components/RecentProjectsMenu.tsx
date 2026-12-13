import type { RemoteCatalogHost } from "../../shared/ipc-types";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ProjectConfig, RemoteProjectCreateResult } from "../types";
import { compactDir } from "../project-path";
import { projectMatchScore, recentMenuProjects } from "../project-reload";

/** The folder button and its dropdown of closed and open projects, with a filter. Shared by the top
 *  bar and both left-rail layouts, which style the button and the menu differently. */
export function RecentProjectsMenu({
  closedProjects,
  openProjects = [],
  recentSlugs = [],
  homeDir,
  blockChrome,
  onOpenProject,
  onRemoteProject,
  buttonClassName,
  menuClassName = "",
}: {
  closedProjects: ProjectConfig[];
  openProjects?: ProjectConfig[];
  /** Project slugs, most recently opened first. */
  recentSlugs?: string[];
  homeDir: string;
  blockChrome: boolean;
  onRemoteProject: (result: RemoteProjectCreateResult, target: string) => Promise<void>;
  onOpenProject: (slug: string) => void;
  buttonClassName: string;
  menuClassName?: string;
}) {
  const [showRecent, setShowRecent] = useState(false);
  const [recentFilter, setRecentFilter] = useState("");
  const [hosts, setHosts] = useState<RemoteCatalogHost[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [opening, setOpening] = useState(false);
  const catalogStarted = useRef(false);
  useEffect(() => {
    if (showRecent) catalogStarted.current = true;
    if (!catalogStarted.current) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      let delay = 60_000;
      try {
        const rows = await window.aya.remoteProjectCatalog();
        if (disposed) return;
        setHosts(rows);
        setCatalogError("");
        if (showRecent && rows.some(h => h.status === "refreshing")) delay = 1000;
      } catch {
        if (!disposed) setCatalogError("Could not load saved hosts.");
      }
      if (!disposed) timer = setTimeout(read, delay);
    }
    void read();
    return () => { disposed = true; clearTimeout(timer); };
  }, [showRecent]);
  const recentRef = useRef<HTMLDivElement>(null);
  const recentFilterRef = useRef<HTMLInputElement>(null);

  const recentProjects = useMemo(
    () => recentMenuProjects(closedProjects, openProjects, "", homeDir, recentSlugs),
    [closedProjects, openProjects, homeDir, recentSlugs],
  );
  const filteredRecentProjects = useMemo(
    () => recentMenuProjects(closedProjects, openProjects, recentFilter, homeDir, recentSlugs),
    [closedProjects, openProjects, recentFilter, homeDir, recentSlugs],
  );

  useEffect(() => {
    if (!showRecent) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!recentRef.current?.contains(e.target as Node)) setShowRecent(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setShowRecent(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [showRecent]);

  const focusFilter = recentProjects.length > 1 || hosts.length > 0;
  useEffect(() => {
    if (!showRecent) {
      setRecentFilter("");
      return;
    }

    if (!focusFilter) return;
    const id = window.requestAnimationFrame(() => {
      recentFilterRef.current?.focus();
      recentFilterRef.current?.select();
    });
    return () => window.cancelAnimationFrame(id);
  }, [showRecent, focusFilter]);

  const query = recentFilter.trim().toLowerCase();
  // Remote projects on saved hosts not yet in the list: by name, or best match first when filtering.
  const discovered = hosts.flatMap(host => host.projects.filter(project =>
    !recentProjects.some(p => p.remote?.directory === project.directory && p.remote.hostId === host.hostId),
  ).map(project => ({
    host, project,
    score: query ? projectMatchScore(project.name, [project.directory, host.label, host.sshTarget], query) : 1,
  }))).filter(d => d.score > 0)
    .sort((a, b) => b.score - a.score || a.project.name.localeCompare(b.project.name));
  async function openRemote(host: RemoteCatalogHost, directory: string) {
    if (!host.hostId || opening) return;
    setOpening(true);
    try {
      const result = await window.aya.resolveRemoteProject(host.sshTarget, host.hostId, directory);
      await onRemoteProject(result, host.sshTarget);
      setShowRecent(false);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    } finally { setOpening(false); }
  }
  return (
    <div className="aya-recent-projects" ref={recentRef}>
      <button
        type="button"
        className={buttonClassName}
        title={
          blockChrome
            ? "Recent projects (close the open dialog first)"
            : "Recent projects"
        }
        aria-label="Recent projects"
        // Inline dropdown, not a modal — keep terminal focus (same reason
        // as the usage chips); without this the folder toggle forces a
        // re-click to resume typing.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShowRecent((v) => !v)}
        disabled={blockChrome}
        aria-haspopup="menu"
        aria-expanded={showRecent}
      >
        <span style={{ fontFamily: "Material Symbols Outlined" }}>folder_open</span>
      </button>
      {showRecent && (
        <div className={`aya-recent-menu ${menuClassName}`.trim()} role="menu">
          <div className="aya-recent-menu-title">Recent projects</div>
          {(recentProjects.length > 0 || hosts.length > 0) && (
            <div className="aya-recent-menu-filter">
              <span
                className="aya-recent-menu-filter-icon"
                style={{ fontFamily: "Material Symbols Outlined" }}
                aria-hidden="true"
              >
                search
              </span>
              <input
                ref={recentFilterRef}
                value={recentFilter}
                onChange={(e) => setRecentFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setShowRecent(false);
                  }
                }}
                placeholder="Search project, host or path"
                aria-label="Filter recent projects"
              />
            </div>
          )}
          {recentProjects.length === 0 && !hosts.length ? (
            <div className="aya-recent-menu-empty">No closed projects</div>
          ) : filteredRecentProjects.length === 0 && !discovered.length && !hosts.some(h => h.status === "refreshing") ? (
            <div className="aya-recent-menu-empty">No matching projects</div>
          ) : (
            filteredRecentProjects.map((p) => (
              <button
                key={p.slug}
                className="aya-recent-menu-item"
                role="menuitem"
                onClick={() => {
                  setShowRecent(false);
                  onOpenProject(p.slug);
                }}
              >
                <span className="aya-recent-menu-name">{p.name}</span>
                <span className="aya-recent-menu-path">
                  {p.remote ? `${p.remote.label} (${p.remote.sshTarget}) · ${p.remote.directory}` : `Local · ${compactDir(p.directory, homeDir)}`}
                </span>
              </button>
            ))
          )}
          {discovered.length > 0 && <div className="aya-recent-menu-title">Projects on saved hosts</div>}
          {discovered.map(({ host, project }) => (
            <button key={JSON.stringify([host.sshTarget, project.directory])} role="menuitem"
              className="aya-recent-menu-item" disabled={opening}
              onClick={() => void openRemote(host, project.directory)}>
              <span className="aya-recent-menu-name">{project.name}</span>
              <span className="aya-recent-menu-path">{host.label} ({host.sshTarget}) · {project.directory}</span>
            </button>
          ))}
          {hosts.some(h => h.status === "refreshing") && <div className="aya-recent-menu-empty" role="status">Refreshing remote projects…</div>}
          {hosts.filter(h => h.status === "unavailable").map(h => <div key={h.sshTarget} className="aya-recent-menu-empty">{h.sshTarget} · unavailable</div>)}
          {catalogError && <div className="aya-recent-menu-empty">{catalogError}</div>}
        </div>
      )}
    </div>
  );
}
