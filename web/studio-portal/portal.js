(() => {
  "use strict";

  // Set this value to the relative or absolute URL of a published standalone build.
  // Leave it empty until a real artifact is ready; the button remains disabled.
  const DOWNLOAD_URL = "./downloads/WoollyTools-Studio.html";
  const DOWNLOAD_FILENAME = "WoollyTools-Studio.html";

  const button = document.getElementById("downloadButton");
  const buttonLabel = document.getElementById("buttonLabel");
  const status = document.getElementById("downloadStatus");
  const help = document.getElementById("downloadHelp");
  if (!button || !buttonLabel || !status || !help) return;

  if (!DOWNLOAD_URL.trim()) return;

  const link = document.createElement("a");
  link.href = DOWNLOAD_URL;
  link.download = DOWNLOAD_FILENAME;
  link.className = button.className;
  link.innerHTML = `<span>Download offline build</span><span class="button-arrow" aria-hidden="true">↓</span>`;
  link.setAttribute("aria-describedby", "downloadHelp");
  link.setAttribute("aria-label", `Download WoollyTools Studio offline build, ${DOWNLOAD_FILENAME}`);
  button.replaceWith(link);
  const launchButton = document.createElement("button");
  launchButton.type = "button";
  launchButton.className = "button button-dark";
  launchButton.textContent = "Open once in a blank tab";
  launchButton.setAttribute("aria-describedby", "downloadHelp");
  launchButton.addEventListener("click", async () => {
    const blank = window.open("about:blank", "_blank");
    if (!blank) {
      status.textContent = "POPUP BLOCKED — USE THE DOWNLOAD LINK";
      help.textContent = "Your browser blocked the blank tab. Download the HTML file above and open it locally.";
      return;
    }
    launchButton.disabled = true;
    blank.document.title = "Loading WoollyTools Studio…";
    blank.document.body.textContent = "Loading the standalone HTML file…";
    try {
      const response = await fetch(DOWNLOAD_URL, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error(`The standalone file could not be loaded (HTTP ${response.status}).`);
      const html = await response.text();
      blank.document.open();
      blank.document.write(html);
      blank.document.close();
      status.textContent = "STUDIO OPENED IN A SEPARATE TAB";
    } catch (error) {
      blank.document.body.textContent = `${error.message || String(error)} Download the HTML file from the portal instead.`;
      help.textContent = "The blank tab could not load the file. Download the standalone HTML and open it locally.";
    } finally {
      launchButton.disabled = false;
    }
  });
  link.after(launchButton);
  status.textContent = "STANDALONE BUILD READY";
  status.previousElementSibling?.classList.add("is-ready");
  help.textContent = `${DOWNLOAD_FILENAME} · Published standalone toolset`;
  const pendingItem = document.querySelector(".download-meta li.pending");
  if (pendingItem) pendingItem.innerHTML = '<span class="check">✓</span><span>Standalone build published</span>';
})();
