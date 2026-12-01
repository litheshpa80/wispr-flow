"""FastAPI application entry point for Awaaz Dukaan."""

from contextlib import asynccontextmanager
import os
import threading

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import IntegrityError

from app.database.session import DATABASE_URL, SessionLocal, init_db
from app.routes import dashboard, orders, products, voice
from app.services.seed_service import seed_initial_data

_DB_INIT_LOCK = threading.Lock()
_DB_READY_URL: str = ""


def ensure_db_ready() -> None:
    """Ensure DB tables and initial demo seed exist (serverless cold-start safe)."""
    global _DB_READY_URL
    if _DB_READY_URL == DATABASE_URL:
        return
    with _DB_INIT_LOCK:
        if _DB_READY_URL == DATABASE_URL:
            return
        init_db()
        db = SessionLocal()
        try:
            seed_initial_data(db)
        except IntegrityError:
            db.rollback()
        finally:
            db.close()
        _DB_READY_URL = DATABASE_URL


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize SQLite schema and seed initial demo records on startup."""
    ensure_db_ready()
    yield


app = FastAPI(
    title="Awaaz Dukaan API",
    description="Voice-first digital storefront backend for small Indian businesses.",
    version="1.0.0",
    lifespan=lifespan,
)


@app.middleware("http")
async def _ensure_serverless_db_middleware(request: Request, call_next):
    ensure_db_ready()
    return await call_next(request)

cors_origins_raw = os.getenv("CORS_ORIGINS", "*")
cors_origins = (
    ["*"]
    if cors_origins_raw.strip() == "*"
    else [o.strip() for o in cors_origins_raw.split(",") if o.strip()]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(products.router)
app.include_router(orders.router)
app.include_router(voice.router)
app.include_router(dashboard.router)


@app.get("/health", tags=["health"])
def health_check() -> dict:
    """Service liveness and readiness probe."""
    return {"status": "ok", "service": "awaaz-dukaan-backend", "version": "1.0.0"}
