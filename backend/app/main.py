"""FastAPI application entry point for Awaaz Dukaan."""

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database.session import SessionLocal, init_db
from app.routes import dashboard, orders, products, voice
from app.services.seed_service import seed_initial_data


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize SQLite schema and seed initial demo records on startup."""
    init_db()
    db = SessionLocal()
    try:
        seed_initial_data(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="Awaaz Dukaan API",
    description="Voice-first digital storefront backend for small Indian businesses.",
    version="1.0.0",
    lifespan=lifespan,
)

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
