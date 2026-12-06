import "./styles/index.css";
import { useEffect } from "react";
import { Check, PanelLeftClose, PanelLeftOpen, Save, X } from "lucide-react";
import { DirectorDeskShell } from "./app/layout/DirectorDeskShell";
import { DirectorCanvas } from "./editor/canvas/DirectorCanvas";
import { holdAutosave, saveAndClose, useStatus, retrySave, SAVED } from "./editor/io/session";
import { useT } from "../i18n";
import { useMotionClock } from "./editor/store/motionPlayback";
import { useDirectorStore } from "./editor/store/directorStore";

function isEditableShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;

  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export default function App() {
  const t = useT();
  const status = useStatus();
  const viewMode = useDirectorStore((state) => state.viewMode);
  const setViewMode = useDirectorStore((state) => state.setViewMode);

  const drawing = useMotionClock(state => state.drawingId !== null);
  const collapsed = useDirectorStore(state => state.viewportPanelsCollapsed);
  const togglePanels = useDirectorStore(state => state.toggleViewportPanelsCollapsed);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (useMotionClock.getState().drawingId !== null) {
        if (event.key === "Escape") {
          event.preventDefault();
          useMotionClock.setState({ drawingId: null });
        }
        return;
      }
      if (isEditableShortcutTarget(event.target)) return;
      if (event.key === "Escape") { event.preventDefault(); void saveAndClose(); return; }
      if (!event.metaKey && !event.ctrlKey) return;

      const key = event.key.toLowerCase();
      if (key === "c") {
        event.preventDefault();
        useDirectorStore.getState().copySelectedObjects();
        return;
      }

      if (key === "v") {
        event.preventDefault();
        useDirectorStore.getState().pasteClipboardObjects();
        return;
      }

      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        useDirectorStore.getState().undo();
      }
    }

    const press = () => holdAutosave(true);
    const release = () => holdAutosave(false);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  }, []);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-left">
          <h1 className="top-bar-title">{t("studio.title")}</h1>
          <button type="button" className="top-bar-action-button panel-toggle" aria-controls="director-scene director-properties" aria-expanded={!collapsed} aria-label={collapsed ? t("app.showSidebars") : t("app.hideSidebars")} title={collapsed ? t("app.showSidebars") : t("app.hideSidebars")} onClick={togglePanels}>
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}{collapsed && <span>{t("app.expandSidebars")}</span>}
          </button>
        </div>
        <div className="top-bar-center">
          <div className="mode-toggle ui-segmented" role="group" aria-label={t("app.viewMode")}>
            <button
              className={`mode-toggle-button ui-segmented-item ${viewMode === "director" ? "ui-segmented-item-active" : ""}`}
              aria-pressed={viewMode === "director"}
              type="button"
              disabled={drawing}
              onClick={() => setViewMode("director")}
            >
              {t("app.directorView")}
            </button>
            <button
              className={`mode-toggle-button ui-segmented-item ${viewMode === "camera" ? "ui-segmented-item-active" : ""}`}
              aria-pressed={viewMode === "camera"}
              type="button"
              disabled={drawing}
              onClick={() => setViewMode("camera")}
            >
              {t("app.cameraView")}
            </button>
          </div>
        </div>
        <div className="top-bar-actions">
          <button type="button" className="save-action" aria-label={t("app.saveScene")} title={t("app.saveScene")} onClick={() => void retrySave()}>
            {status === SAVED ? <Check size={15} /> : <Save size={15} />}<span>{status === SAVED ? t("app.saved") : t("app.save")}</span>
          </button>
          <button className="top-bar-action-button" type="button" aria-label={t("studio.close")} title={t("studio.close")} onClick={() => void saveAndClose()}><X size={18} /></button>
        </div>
      </header>
      <DirectorDeskShell>
        <DirectorCanvas />
        <div className="viewport-notice" role="status">{status !== SAVED && status}</div>
      </DirectorDeskShell>
    </div>
  );
}
