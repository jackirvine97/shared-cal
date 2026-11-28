"""The built React app, served by the same Lambda as the API.

In AWS the deploy bundles the frontend build into the Lambda zip (as `web/`), so the app and the API
share one HTTPS address: no CORS, and the session cookie is a plain first-party cookie. Locally Vite
serves the app and proxies /api here, so this stays off (SHARED_CAL_WEB_DIR unset).
"""

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

# Vite puts a content hash in every file name under assets/, so a new build means new names and
# browsers can keep these for a year. Everything else (index.html, the manifest, the icon) is
# checked on every load, so a deploy shows up straight away.
CACHE_FOREVER = "public, max-age=31536000, immutable"
CACHE_REVALIDATE = "no-cache"


def add_web_app(app: FastAPI, web_dir: Path) -> None:
    root = web_dir.resolve()
    assets = root / "assets"
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"No index.html in {root}: is the web build missing from the bundle?")

    # Registered after the API's routes, so it only sees paths they don't handle.
    @app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def web(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404)

        file = (root / path).resolve()
        if path and file.is_file() and file.is_relative_to(root):
            cache = CACHE_FOREVER if file.is_relative_to(assets) else CACHE_REVALIDATE
            return FileResponse(file, headers={"Cache-Control": cache})

        # A missing file (anything with an extension) is a real 404. Any other path is a page of the
        # app, like /settings, so it gets the app shell and the app shows that page.
        if "." in path.rsplit("/", 1)[-1]:
            raise HTTPException(status_code=404)
        return FileResponse(index, headers={"Cache-Control": CACHE_REVALIDATE})
