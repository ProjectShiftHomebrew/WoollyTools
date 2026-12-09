export function createEmbeddedEditorViewCache(launcher) {
  const views = new Map();

  return {
    register(key, view) {
      views.set(key, view);
    },
    show(key, status) {
      const view = views.get(key);
      if (!view) return false;
      launcher.hidden = true;
      view.hidden = false;
      if (status) status.textContent = "";
      return true;
    },
    hide(view) {
      view.hidden = true;
      launcher.hidden = false;
      launcher.scrollIntoView({ behavior: "smooth", block: "start" });
    },
  };
}
