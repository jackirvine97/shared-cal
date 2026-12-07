from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware

from shared_cal.config import Settings, get_settings
from shared_cal.notify import DiscordWebhook
from shared_cal.routers import auth, categories, events, users
from shared_cal.store import Store
from shared_cal.web import add_web_app


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    show_docs = settings.env != "prd"

    app = FastAPI(
        title="Shared Cal",
        docs_url="/api/docs" if show_docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if show_docs else None,
    )

    app.state.settings = settings
    app.state.store = Store.connect(settings.table_name, settings.aws_region, settings.aws_profile)
    app.state.discord = DiscordWebhook(settings)

    # The Lambda answers browsers directly, with nothing in front to compress or add headers.
    app.add_middleware(GZipMiddleware, minimum_size=1024)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        return response

    @app.get("/api/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok", "env": settings.env}

    for module in (auth, users, categories, events):
        app.include_router(module.router)

    if settings.web_dir:
        add_web_app(app, settings.web_dir)

    return app
