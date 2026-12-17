import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCacheHandler(SimpleHTTPRequestHandler):
    portal_assets = {
        "/studio-portal/portal.css",
        "/studio-portal/portal.js",
        "/downloads/WoollyTools-Studio.html",
        "/CREDITS.md",
        "/update-checker/index.html",
        "/switch-toolbox/index.html",
        "/coming-soon.html",
    }

    def _allow_portal_path(self):
        path, separator, query = self.path.partition("?")
        if path in ("/", "/index.html"):
            self.path = "/studio-portal/index.html" + (separator + query if separator else "")
            return True
        if path in ("/update-checker", "/update-checker/"):
            self.path = "/update-checker/index.html" + (separator + query if separator else "")
            return True
        if path in ("/switch-toolbox", "/switch-toolbox/"):
            self.path = "/switch-toolbox/index.html" + (separator + query if separator else "")
            return True
        if path in (
            "/merino", "/merino/", "/merino/index.html",
            "/miyamoto", "/miyamoto/", "/miyamoto/index.html",
            "/spotlight", "/spotlight/", "/spotlight/index.html",
        ):
            self.path = "/coming-soon.html" + (separator + query if separator else "")
            return True
        return path in self.portal_assets

    def guess_type(self, path):
        if path.endswith("/update-checker/index.html"):
            return "application/json"
        return super().guess_type(path)

    def do_GET(self):
        if self.path.partition("?")[0] == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if not self._allow_portal_path():
            self.send_error(404, "Only the Studio portal, offline download, and browser editor routes are served.")
            return
        super().do_GET()

    def do_HEAD(self):
        if self.path.partition("?")[0] == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if not self._allow_portal_path():
            self.send_error(404, "Only the Studio portal, offline download, and browser editor routes are served.")
            return
        super().do_HEAD()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        path = self.path.partition("?")[0]
        if path in ("/update-checker/index.html", "/downloads/WoollyTools-Studio.html"):
            self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()


if __name__ == "__main__":
    web_dir = Path(__file__).resolve().parent
    port = int(os.environ["PORT"])
    handler = partial(NoCacheHandler, directory=str(web_dir))
    with ThreadingHTTPServer(("0.0.0.0", port), handler) as server:
        print(f"Serving {web_dir} on 0.0.0.0:{port} (cache disabled)", flush=True)
        server.serve_forever()
