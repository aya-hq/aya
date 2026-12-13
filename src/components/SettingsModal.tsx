import type { StudioAppearance } from "../hooks/useStudioAppearance";
import type { AppThemePreference } from "../app-preferences";
import { useModalFocus } from './useModalFocus';
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AyaIntelligenceConfig,
  type HarnessDef,
  type LayoutMode,
  type Preset,
  type Snippet,
  type Theme,
  type OmarchyStatus,
} from "../types";
import type { SettingsTab } from "../settings-tabs";
import { MachinesSettings } from "./MachinesSettings";
import { DiagnosticsTab } from "./settings/DiagnosticsTab";
import { UpdatesTab } from "./settings/UpdatesTab";
import { KanbanTab, type KanbanProject } from "./settings/KanbanTab";
import { SettingsHeader, SettingsIcon } from "./settings/parts";
import { GeneralTab } from "./settings/GeneralTab";
import { useAgentHooks } from "./settings/useAgentHooks";
import { useSettingsDrafts } from "./settings/useSettingsDrafts";
import { IntelligenceTab } from "./settings/IntelligenceTab";
import { PresetsTab } from "./settings/PresetsTab";
import { SnippetsTab } from "./settings/SnippetsTab";
import { ThemesTab } from "./settings/ThemesTab";
import type { MacOptionKeyMode } from "../terminal-option-key";
import type { TerminalSoundCue } from "../terminal-sound-prefs";
import { closeFromBackdropClick, markBackdropMouseDown } from "./modal-backdrop";
import { StatusConsentDialog, UsageConsentDialog } from "./settings/HookConsentDialogs";

interface Props {
  presets: Preset[];
  defaults: Preset[];
  snippets: Snippet[];
  themes: Theme[];
  activeThemeId: string;
  studio: StudioAppearance;
  appThemePreference: AppThemePreference;
  onAppThemePreferenceChange: (
    theme: AppThemePreference,
  ) => void;
  terminalFontFamily: string;
  onTerminalFontFamilyChange: (fontFamily: string) => void;
  showUsageHarnessName: boolean;
  onShowUsageHarnessNameChange: (show: boolean) => void;
  showGitHubLink: boolean;
  onShowGitHubLinkChange: (show: boolean) => void;
  layoutMode: LayoutMode;
  onLayoutModeChange: (mode: LayoutMode) => void;
  harnessSearchEnabled: boolean;
  onHarnessSearchEnabledChange: (enabled: boolean) => void;
  kanbanEnabled: boolean;
  onKanbanEnabledChange: (enabled: boolean) => void;
  kanbanBacklogOnShelf: boolean;
  onKanbanBacklogOnShelfChange: (enabled: boolean) => void;
  /** The active local project, for Kanban > Create backlog column. */
  kanbanProject: KanbanProject | null;
  terminalSoundsEnabled: boolean;
  onTerminalSoundsEnabledChange: (enabled: boolean) => void;
  terminalSoundOverrides: Record<string, boolean>;
  onTerminalSoundOverridesChange: (overrides: Record<string, boolean>) => void;
  customWaitingSound: string | null;
  customDoneSound: string | null;
  onCustomSoundChange: (cue: TerminalSoundCue, path: string | null) => void;
  localSummariesEnabled: boolean;
  onLocalSummariesEnabledChange: (enabled: boolean) => void;
  ayaIntelligence: AyaIntelligenceConfig;
  onAyaIntelligenceChange: (config: AyaIntelligenceConfig) => void;
  autoSummaryStatus: {
    terminalCount: number;
    terminalsWithLines: number;
    totalLines: number;
    lastEvent: string;
  };
  onRefreshSummaries: () => void;
  macOptionKeyMode: MacOptionKeyMode;
  onMacOptionKeyModeChange: (mode: MacOptionKeyMode) => void;
  onClose: () => void;
  requestCloseRef: { current: (() => void) | null };
  onSave: (presets: Preset[]) => Promise<void> | void;
  onSaveSnippets: (snippets: Snippet[]) => Promise<void> | void;
  onSaveThemes: (
    themes: Theme[],
    activeThemeId: string,
  ) => Promise<void> | void;
  onImportTheme: () => Promise<Theme | null>;
  /** Restart the detached PTY host (#28). Kills running terminals, so the
   *  button confirms first. Resolves the reason when the restart did not finish, else null. */
  onRestartPtyHost: () => Promise<string | null> | void;
  initialTab?: SettingsTab;
}

export function SettingsModal({
  presets,
  defaults,
  snippets,
  themes: initialThemes,
  activeThemeId: initialActiveThemeId,
  studio,
  appThemePreference,
  onAppThemePreferenceChange,
  terminalFontFamily,
  onTerminalFontFamilyChange,
  showUsageHarnessName,
  onShowUsageHarnessNameChange,
  showGitHubLink,
  onShowGitHubLinkChange,
  layoutMode,
  onLayoutModeChange,
  harnessSearchEnabled,
  onHarnessSearchEnabledChange,
  kanbanEnabled,
  onKanbanEnabledChange,
  kanbanBacklogOnShelf,
  onKanbanBacklogOnShelfChange,
  kanbanProject,
  terminalSoundsEnabled,
  onTerminalSoundsEnabledChange,
  terminalSoundOverrides,
  onTerminalSoundOverridesChange,
  customWaitingSound,
  customDoneSound,
  onCustomSoundChange,
  localSummariesEnabled,
  onLocalSummariesEnabledChange,
  ayaIntelligence,
  onAyaIntelligenceChange,
  autoSummaryStatus,
  onRefreshSummaries,
  macOptionKeyMode,
  onMacOptionKeyModeChange,
  onClose,
  requestCloseRef,
  onSave,
  onSaveSnippets,
  onSaveThemes,
  onImportTheme,
  onRestartPtyHost,
  initialTab = "general",
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const consentOpenerRef = useRef<HTMLElement | null>(null);
  const isWeb = window.aya.isWeb === true;
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [dirtyBackends, setDirtyBackends] = useState<Set<string>>(() => new Set());
  const [backendGeneration, setBackendGeneration] = useState(0);
  const [backendSaving, setBackendSaving] = useState(false);
  const [discardBackendAction, setDiscardBackendAction] = useState<{ action: () => void; saveOtherSettings: boolean } | null>(null);
  const onBackendDirtyChange = useCallback((id: string, dirty: boolean) => {
    setDirtyBackends(current => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  const {draft, activePresetKey, setActivePresetKey, snippetDraft, themes, activeThemeId, themesDirty, presetsDirty, snippetsDirty, snippetsSaveError, importError, saving, errors, updateRow, updateAgentFields, removeRow, addRow, addClaudeAccount, addSuggestion, addCodexAccount, updateSnippetRow, removeSnippetRow, addSnippetRow, resetPresetsToDefaults, setActiveTheme, deleteTheme, importTheme, handleSave} = useSettingsDrafts({ presets, defaults, snippets, initialThemes, initialActiveThemeId, onSave, onSaveSnippets, onSaveThemes, onImportTheme, onClose, setActiveTab });
  const { usageHook, usageHookBusy, enableUsageHook, disableUsageHook, statusHook, statusHookBusy, statusHookError, enableStatusHook, disableStatusHook } = useAgentHooks();
  const [showUsageConsent, setShowUsageConsent] = useState(false);
  const [showStatusConsent, setShowStatusConsent] = useState(false);
  const [omarchy, setOmarchy] = useState<OmarchyStatus | null>(null);
  const [localSummaryStatus, setLocalSummaryStatus] = useState<
    "checking" | "available" | "unavailable" | null
  >(null);
  // Aya Web (experimental): status is main-process state (web.json + the
  // running server), loaded on open and refreshed after every change.
  // PATH-scan result cached once per modal open. Derived `suggested` below
  // is the not-yet-added subset; recomputed each render against the live
  // draft so a row added via the suggestions immediately drops from the
  // list without waiting for Save.
  const [allHarnesses, setAllHarnesses] = useState<HarnessDef[]>([]);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  // The Kanban tab exists only while the board is on; turning it off returns to General.
  useEffect(() => {
    if (!kanbanEnabled && activeTab === "kanban") setActiveTab("general");
  }, [kanbanEnabled, activeTab]);

  useEffect(() => {
    let cancelled = false;
    void window.aya.scanHarnesses().then((all) => {
      if (!cancelled) setAllHarnesses(all);
    });
    // On mount AND on theme change: `omarchy-theme-set` can run with Settings
    // open, leaving a mount-only read naming the previous theme.
    const refreshOmarchy = () => {
      void window.aya.omarchyStatus().then((status) => {
        if (!cancelled) setOmarchy(status);
      });
    };
    refreshOmarchy();
    const stopOmarchyWatch = window.aya.onOmarchyThemeChange(refreshOmarchy);
    if (window.aya.platform === "darwin") {
      setLocalSummaryStatus("checking");
      void window.aya
        .summarizeLocal({
          kind: "terminal",
          lines: [
            "Aya local summaries status check",
            "Checking Apple Intelligence model availability",
            "No user terminal output is included",
          ],
        })
        .then((status) => {
          if (!cancelled) {
            setLocalSummaryStatus(status.available ? "available" : "unavailable");
          }
        })
        .catch(() => {
          if (!cancelled) setLocalSummaryStatus("unavailable");
        });
    }
    return () => {
      cancelled = true;
      stopOmarchyWatch();
    };
  }, []);

  const confirmUsageHook = () => {
    closeConsent(() => setShowUsageConsent(false));
    void enableUsageHook();
  };
  const confirmStatusHook = () => {
    closeConsent(() => setShowStatusConsent(false));
    void enableStatusHook();
  };

  const patchAyaIntelligence = (patch: Partial<AyaIntelligenceConfig>) => {
    if (patch.provider) onLocalSummariesEnabledChange(true);
    onAyaIntelligenceChange({ ...ayaIntelligence, ...patch });
  };

  const existingCmds = new Set(
    draft.map((p) => p.command.trim().toLowerCase()),
  );
  const existingIds = new Set(draft.map((p) => p.id));
  const suggested = allHarnesses.filter(
    (h) =>
      !existingCmds.has(h.command.trim().toLowerCase()) &&
      !existingIds.has(h.id),
  );

  const closeConsent = (close: () => void) => {
    const opener = consentOpenerRef.current;
    close();
    window.requestAnimationFrame(() => {
      if (opener?.isConnected && !opener.hasAttribute("disabled")) {
        opener.focus();
      } else {
        dialogRef.current?.focus();
      }
      consentOpenerRef.current = null;
    });
  };

  const guardBackendChanges = (action: () => void, saveOtherSettings = false) => {
    if (backendSaving) return;
    if (!dirtyBackends.size) { action(); return; }
    consentOpenerRef.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setDiscardBackendAction({ action, saveOtherSettings });
  };
  const cancelBackendDiscard = () => closeConsent(() => setDiscardBackendAction(null));
  const confirmBackendDiscard = () => {
    const action = discardBackendAction?.action;
    setDiscardBackendAction(null);
    setDirtyBackends(new Set());
    setBackendGeneration(value => value + 1);
    consentOpenerRef.current = null;
    action?.();
  };

  const requestClose = () => {
    if (showUsageConsent) closeConsent(() => setShowUsageConsent(false));
    else if (showStatusConsent) closeConsent(() => setShowStatusConsent(false));
    else if (discardBackendAction) cancelBackendDiscard();
    else guardBackendChanges(onClose);
  };
  requestCloseRef.current = requestClose;
  useModalFocus(dialogRef, requestClose, { resolveDialog: () => dialogRef.current?.querySelector<HTMLElement>('.aya-settings-consent-dialog') || dialogRef.current, focusKey: `${showUsageConsent}:${showStatusConsent}:${!!discardBackendAction}` });

  const tabItems: Array<{
    id: SettingsTab;
    label: string;
    icon: string;
    dirty: boolean;
  }> = [
    { id: "general", label: "General", icon: "tune", dirty: false },
    { id: "intelligence", label: "Intelligence", icon: "auto_awesome", dirty: false },
    { id: "updates", label: "Updates", icon: "system_update", dirty: false },
    { id: "diagnostics", label: "Diagnostics", icon: "monitor_heart", dirty: false },
    { id: "machines", label: "Compute", icon: "dns", dirty: dirtyBackends.size > 0 },
    // Only while the board is on (General); off, Settings looks as it did before.
    ...(kanbanEnabled ? [{ id: "kanban" as const, label: "Kanban", icon: "view_kanban", dirty: false }] : []),
    { id: "themes", label: "Themes", icon: "palette", dirty: themesDirty },
    { id: "presets", label: "Presets", icon: "terminal", dirty: presetsDirty },
    { id: "snippets", label: "Snippets", icon: "bolt", dirty: snippetsDirty },
  ];
  const activePreset = draft.find((p) => p.__key === activePresetKey) ?? draft[0];

  return (
    <div
      className="aya-modal-backdrop"
      onMouseDown={markBackdropMouseDown}
      onClick={(e) => closeFromBackdropClick(e, () => guardBackendChanges(onClose))}
    >
      <div
        ref={dialogRef}
        className="aya-modal aya-modal--settings"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {showUsageConsent && <UsageConsentDialog onClose={() => closeConsent(() => setShowUsageConsent(false))} onConfirm={confirmUsageHook} />}
        {showStatusConsent && <StatusConsentDialog onClose={() => closeConsent(() => setShowStatusConsent(false))} onConfirm={confirmStatusHook} />}
        {discardBackendAction && <div className="aya-modal-backdrop" style={{ zIndex: 10 }} onMouseDown={e => { e.stopPropagation(); markBackdropMouseDown(e); }} onClick={e => { e.stopPropagation(); closeFromBackdropClick(e, cancelBackendDiscard); }}>
          <div className="aya-modal aya-settings-consent-dialog" role="dialog" aria-modal="true" aria-label="Discard server changes?" tabIndex={-1} style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
            <div className="aya-modal-title">Discard server changes?</div>
            <div className="aya-modal-hint">Unsaved server settings: {Array.from(dirtyBackends).join(", ")}. Use Save backend to keep them.{discardBackendAction.saveOtherSettings && " Discarding them will save the other settings and try to close this window."}</div>
            <div className="aya-modal-actions">
              <button type="button" className="aya-modal-btn" onClick={cancelBackendDiscard}>Keep editing</button>
              <button type="button" className="aya-modal-btn aya-modal-btn--primary" onClick={confirmBackendDiscard}>{discardBackendAction.saveOtherSettings ? "Discard and save other settings" : "Discard changes"}</button>
            </div>
          </div>
        </div>}
        <div className="aya-settings-chrome" inert={showUsageConsent || showStatusConsent || !!discardBackendAction}>
          <div className="aya-settings-toolbar" role="tablist" aria-label="Settings">
            {tabItems.map((item) => (
              <button
                key={item.id}
                data-testid="settings-tab"
                id={`settings-tab-${item.id}`}
                type="button"
                role="tab"
                aria-label={item.label}
                aria-selected={activeTab === item.id}
                aria-describedby={item.dirty ? `settings-tab-${item.id}-dirty` : undefined}
                disabled={backendSaving}
                className={`aya-settings-tab ${
                  activeTab === item.id ? "aya-settings-tab--active" : ""
                }`}
                onClick={() => item.id === activeTab ? undefined : guardBackendChanges(() => { setActiveTab(item.id); window.requestAnimationFrame(() => document.getElementById(`settings-tab-${item.id}`)?.focus()); })}
              >
                <span className="aya-settings-tab-icon">
                  <SettingsIcon name={item.icon} />
                </span>
                <span>{item.label}</span>
                {item.dirty && <><span className="aya-settings-tab-dirty" aria-hidden="true" /><span id={`settings-tab-${item.id}-dirty`} className="aya-visually-hidden">Unsaved changes</span></>}
              </button>
            ))}
          </div>

          <div className="aya-settings-pane-shell">
            {activeTab === "themes" && (
              <ThemesTab
                themes={themes}
                activeThemeId={activeThemeId}
                setActiveTheme={setActiveTheme}
                deleteTheme={deleteTheme}
                importTheme={importTheme}
                importError={importError}
              />
            )}

            {activeTab === "general" && (
              <GeneralTab
                omarchy={omarchy}
                studio={studio}
                appThemePreference={appThemePreference}
                onAppThemePreferenceChange={onAppThemePreferenceChange}
                terminalFontFamily={terminalFontFamily}
                onTerminalFontFamilyChange={onTerminalFontFamilyChange}
                macOptionKeyMode={macOptionKeyMode}
                onMacOptionKeyModeChange={onMacOptionKeyModeChange}
                isWeb={isWeb}
                showUsageHarnessName={showUsageHarnessName}
                onShowUsageHarnessNameChange={onShowUsageHarnessNameChange}
                showGitHubLink={showGitHubLink}
                onShowGitHubLinkChange={onShowGitHubLinkChange}
                layoutMode={layoutMode}
                onLayoutModeChange={onLayoutModeChange}
                harnessSearchEnabled={harnessSearchEnabled}
                onHarnessSearchEnabledChange={onHarnessSearchEnabledChange}
                kanbanEnabled={kanbanEnabled}
                onKanbanEnabledChange={onKanbanEnabledChange}
                usageHook={usageHook}
                disableUsageHook={disableUsageHook}
                consentOpenerRef={consentOpenerRef}
                setShowUsageConsent={setShowUsageConsent}
                usageHookBusy={usageHookBusy}
                statusHook={statusHook}
                disableStatusHook={disableStatusHook}
                setShowStatusConsent={setShowStatusConsent}
                statusHookBusy={statusHookBusy}
                statusHookError={statusHookError}
                terminalSoundsEnabled={terminalSoundsEnabled}
                onTerminalSoundsEnabledChange={onTerminalSoundsEnabledChange}
                customWaitingSound={customWaitingSound}
                customDoneSound={customDoneSound}
                onCustomSoundChange={onCustomSoundChange}
                presets={presets}
                terminalSoundOverrides={terminalSoundOverrides}
                onTerminalSoundOverridesChange={onTerminalSoundOverridesChange}
              />
            )}

            {activeTab === "intelligence" && (
              <IntelligenceTab
                localSummariesEnabled={localSummariesEnabled}
                onLocalSummariesEnabledChange={onLocalSummariesEnabledChange}
                ayaIntelligence={ayaIntelligence}
                patchAyaIntelligence={patchAyaIntelligence}
                localSummaryStatus={localSummaryStatus}
                onRefreshSummaries={onRefreshSummaries}
                autoSummaryStatus={autoSummaryStatus}
              />
            )}

            {activeTab === "updates" && <UpdatesTab isWeb={isWeb} />}
            {activeTab === "kanban" && kanbanEnabled && (
              <KanbanTab backlogOnShelf={kanbanBacklogOnShelf} onBacklogOnShelfChange={onKanbanBacklogOnShelfChange} project={kanbanProject} />
            )}

            {activeTab === "machines" && (
              <section className="aya-settings-pane">
                <SettingsHeader icon="dns" title="Compute">
                  {isWeb
                    ? "Compute settings and monitoring are available in the desktop app."
                    : "Configure saved SSH environments and monitor local and remote computers, GPU and memory use, model servers, and claims in the status bar. Aya never loads or unloads a model."}
                </SettingsHeader>
                {!isWeb && (
                  <MachinesSettings key={backendGeneration} onDirtyChange={onBackendDirtyChange} onSavingChange={setBackendSaving} />
                )}
              </section>
            )}

            {activeTab === "diagnostics" && (
              <DiagnosticsTab isWeb={isWeb} onRestartPtyHost={onRestartPtyHost} />
            )}

            {activeTab === "presets" && (
              <PresetsTab
                addClaudeAccount={addClaudeAccount}
                addCodexAccount={addCodexAccount}
                addRow={addRow}
                draft={draft}
                activePreset={activePreset}
                setActivePresetKey={setActivePresetKey}
                updateRow={updateRow}
                updateAgentFields={updateAgentFields}
                themes={themes}
                removeRow={removeRow}
                suggested={suggested}
                addSuggestion={addSuggestion}
                errors={errors}
              />
            )}

            {activeTab === "snippets" && (
              <SnippetsTab
                snippetDraft={snippetDraft}
                updateSnippetRow={updateSnippetRow}
                removeSnippetRow={removeSnippetRow}
                addSnippetRow={addSnippetRow}
                snippetsSaveError={snippetsSaveError}
              />
            )}
          </div>
        </div>

        <div className={`aya-modal-actions aya-settings-actions${activeTab === "machines" ? " aya-settings-actions--compute" : ""}`} inert={showUsageConsent || showStatusConsent || !!discardBackendAction}>
          <span role="status" className={backendSaving ? undefined : "aya-visually-hidden"}>{backendSaving ? "Saving server settings…" : ""}</span>
          {activeTab === "presets" ? (
            <button className="aya-modal-btn" onClick={resetPresetsToDefaults}>
              Reset presets to defaults
            </button>
          ) : activeTab === "machines" && !isWeb ? (
            <span className="aya-settings-actions-note">Adding or removing a machine takes effect immediately. Use Save backend for each machine's settings.</span>
          ) : (
            <div />
          )}
          <div style={{ flex: 1 }} />
          <button className="aya-modal-btn" disabled={backendSaving} onClick={() => guardBackendChanges(onClose)}>
            Cancel
          </button>
          <button
            className="aya-modal-btn aya-modal-btn--primary"
            onClick={() => guardBackendChanges(() => { void handleSave(); }, true)}
            disabled={saving || backendSaving}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
