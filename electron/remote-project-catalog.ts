import type { RemoteCatalogHost, RemoteHostInfo } from "../shared/ipc-types";
import type { ProjectConfig } from "../shared/project-team-types";

const REFRESH_MS = 5 * 60_000;
const CONCURRENCY = 4;

/** One cache for all desktop windows. Slow or offline hosts never block a search. */
export function createProjectCatalog(read: (target: string) => Promise<{ host: RemoteHostInfo; projects: ProjectConfig[] }>) {
  const cache = new Map<string, { row: RemoteCatalogHost; nextRead: number }>();
  let active = 0;
  function refresh() {
    for (const entry of cache.values()) {
      if (active >= CONCURRENCY) break;
      if (entry.nextRead > Date.now()) continue;
      entry.nextRead = Infinity;
      entry.row.status = "refreshing";
      active++;
      void Promise.resolve().then(() => read(entry.row.sshTarget)).then(({ host, projects }) => {
        entry.row.hostId = host.id;
        entry.row.projects = projects.filter(p => !p.remote).map(({ name, directory }) => ({ name, directory }));
        entry.row.status = "ready";
      }).catch(() => { entry.row.status = "unavailable"; }).finally(() => {
        entry.nextRead = Date.now() + REFRESH_MS;
        active--;
        refresh();
      });
    }
  }
  return (targets: Map<string, string>): RemoteCatalogHost[] => {
    for (const target of cache.keys()) if (!targets.has(target)) cache.delete(target);
    for (const [sshTarget, label] of targets) {
      const current = cache.get(sshTarget);
      if (current) current.row.label = label;
      else cache.set(sshTarget, { row: { sshTarget, label, projects: [], status: "refreshing" }, nextRead: 0 });
    }
    refresh();
    return Array.from(cache.values(), entry => entry.row);
  };
}
