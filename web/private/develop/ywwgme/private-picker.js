function isGKey(event) {
  const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
  return key === "g" || ((!key || key === "unidentified") &&
    (event.code === "KeyG" || event.keyCode === 71));
}

const PRIVATE_PICKER_HOLD_MS = 10_000;

export function isPrivatePickerShortcut(event) {
  const isG = isGKey(event);
  if (!isG || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target;
  const tag = target?.tagName?.toUpperCase();
  const editing = target?.isContentEditable || tag === "TEXTAREA" || tag === "SELECT" ||
    tag === "INPUT" && !["file", "button", "submit", "reset", "checkbox", "radio", "range"]
      .includes((target.type || "text").toLowerCase());
  return !editing;
}

export function installPrivatePicker({ onSelect, canOpen = () => true, log = () => {} }) {
  const dialog = document.getElementById("privateDialog");
  const form = document.getElementById("privateUnlockForm");
  const passphrase = document.getElementById("privatePassphrase");
  const feedback = document.getElementById("privateFeedback");
  const list = document.getElementById("privateFiles");
  const lock = document.getElementById("privateLock");
  let gShortcutHeld = false;
  let holdTimer = null;

  function resetGHold() {
    gShortcutHeld = false;
    if (holdTimer !== null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
  }

  function openPrivatePicker() {
    if (!gShortcutHeld || dialog.open || !canOpen()) return;
    dialog.showModal();
    log("Opening the private ZIP source picker.");
    void loadList().catch((error) => { feedback.textContent = error.message; });
  }

  async function loadList() {
    feedback.textContent = "Loading saved ZIPs…";
    list.replaceChildren();
    const response = await fetch("/api/woollytools/library", {
      credentials: "same-origin", cache: "no-store",
    });
    if (response.status === 401) {
      form.hidden = false;
      lock.hidden = true;
      feedback.textContent = "Enter the existing private access phrase.";
      passphrase.focus();
      return;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "The private library could not be loaded.");
    form.hidden = true;
    lock.hidden = false;
    const files = (body.files || []).filter((file) => /\.zip$/i.test(file.filename));
    feedback.textContent = files.length
      ? "Use the repaired ZIP for code. A ZIP named Original can only supply raw content/meta assets."
      : "No saved ZIPs were found.";
    for (const file of files) {
      const assetOnly = /original/i.test(file.filename);
      const row = document.createElement("article");
      row.className = "private-file";
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = file.filename;
      const meta = document.createElement("small");
      meta.textContent = `${(Number(file.sizeBytes) / 1024 ** 3).toFixed(2)} GB · ${Number(file.fileCount).toLocaleString()} files`;
      details.append(name, meta);
      const use = document.createElement("button");
      use.type = "button";
      use.className = "small-button";
      use.textContent = assetOnly ? "Use raw assets only" : "Use ZIP";
      use.addEventListener("click", async () => {
        dialog.close();
        await onSelect(file, { assetOnly });
      });
      row.append(details, use);
      list.append(row);
    }
  }

  document.addEventListener("keydown", (event) => {
    if (!isGKey(event)) return;
    if (gShortcutHeld) return;
    gShortcutHeld = true;
    if (!isPrivatePickerShortcut(event) || dialog.open) return;
    event.preventDefault();
    if (!canOpen()) return;
    holdTimer = window.setTimeout(() => {
      holdTimer = null;
      openPrivatePicker();
    }, PRIVATE_PICKER_HOLD_MS);
  }, true);
  document.addEventListener("keyup", (event) => {
    if (isGKey(event)) resetGHold();
  }, true);
  window.addEventListener("blur", resetGHold);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) resetGHold();
  });
  document.getElementById("privateClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { passphrase.value = ""; });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button");
    submit.disabled = true;
    feedback.textContent = "Checking private access…";
    try {
      const response = await fetch("/api/woollytools/private-access", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passphrase: passphrase.value }),
      });
      passphrase.value = "";
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Private access was not accepted.");
      await loadList();
    } catch (error) {
      passphrase.value = "";
      feedback.textContent = error.message;
      passphrase.focus();
    } finally {
      submit.disabled = false;
    }
  });
  lock.addEventListener("click", async () => {
    try {
      const response = await fetch("/api/woollytools/private-access", {
        method: "DELETE", credentials: "same-origin", cache: "no-store",
      });
      if (!response.ok) throw new Error("The server could not lock this library.");
      await loadList();
    } catch (error) {
      feedback.textContent = error.message;
      log("Private-library lock request failed.", "error");
    }
  });
}
