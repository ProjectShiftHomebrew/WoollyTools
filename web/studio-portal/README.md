# WoollyTools Studio portal

This is a standalone, dependency-free download portal. It does not modify the existing `web/index.html` or editor implementation.

## Publish a real download

Open `portal.js` and set `DOWNLOAD_URL` to the path or URL of an actual, tested standalone WoollyTools build. Keep it empty until that artifact exists. `DOWNLOAD_FILENAME` controls the suggested filename. When configured, the disabled button is replaced with a download link and the page status updates to “Standalone build ready.”

For a build stored alongside the portal, use a relative URL such as `./downloads/woollytools-studio-offline.zip` and place the actual file at that path. For a release hosted elsewhere, use its actual published URL. Do not point this at the browser workshop or an unbuilt placeholder.

## Serve

Serve this directory as static files. Open `index.html` directly for a local preview or host the directory at the desired portal path. It has no external runtime, font, or CDN dependencies.

## Scope

The standalone download includes WoollyTools, supported Switch WebBox formats, Merino's GFA/MAPBIN/BSON workflows, Miyamoto's NSMBU/NSLU SZS object-placement tool, and Spotlight's SZS/SARC BYML scene editor. These are browser ports with defined coverage, not complete desktop replacements; consult each tool's interface for limitations.
