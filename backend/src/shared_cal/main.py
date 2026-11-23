import hmac

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from shared_cal.config import Settings, get_settings
from shared_cal.routers import auth, categories, events, users
from shared_cal.store import Store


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

    if secret := settings.origin_verify_secret:

        @app.middleware("http")
        async def require_cdn_origin(request: Request, call_next):
            if not hmac.compare_digest(request.headers.get("x-origin-verify", ""), secret):
                return JSONResponse({"detail": "Forbidden"}, status_code=403)
            return await call_next(request)

    @app.get("/api/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok", "env": settings.env}

    for module in (auth, users, categories, events):
        app.include_router(module.router)

    return app
