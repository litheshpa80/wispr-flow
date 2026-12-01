"""Database configuration and session management for Awaaz Dukaan."""

import os
from pathlib import Path
from typing import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

DEFAULT_DB_PATH = (
    Path("/tmp") / "awaaz_dukaan.db"
    if (os.getenv("VERCEL") or os.getenv("VERCEL_ENV"))
    else Path(__file__).resolve().parent.parent.parent / "data" / "awaaz_dukaan.db"
)
_raw_db_url = os.getenv("DATABASE_URL") or f"sqlite:///{DEFAULT_DB_PATH.as_posix()}"
if _raw_db_url.startswith("postgres://"):
    _raw_db_url = _raw_db_url.replace("postgres://", "postgresql://", 1)
DATABASE_URL = _raw_db_url

if DATABASE_URL.startswith("sqlite:///"):
    sqlite_file = DATABASE_URL.replace("sqlite:///", "", 1)
    if sqlite_file != ":memory:":
        Path(sqlite_file).parent.mkdir(parents=True, exist_ok=True)

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(
    DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=not DATABASE_URL.startswith("sqlite"),
    echo=False,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Base declarative class for SQLAlchemy ORM models."""


def get_db() -> Generator[Session, None, None]:
    """Yield a database session and ensure closure after request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all database tables and safely backfill new columns on existing SQLite DBs."""
    from app.models import models  # noqa: F401

    Base.metadata.create_all(bind=engine)

    if DATABASE_URL.startswith("sqlite"):
        order_migrations = {
            "payment_status": "VARCHAR(30) NOT NULL DEFAULT 'unpaid'",
            "payment_method": "VARCHAR(60) NOT NULL DEFAULT ''",
            "payment_reference": "VARCHAR(120) NOT NULL DEFAULT ''",
            "payment_upi_id": "VARCHAR(120) NOT NULL DEFAULT ''",
            "paid_amount": "FLOAT",
            "paid_at": "DATETIME",
        }
        with engine.begin() as conn:
            existing_cols = {
                row[1]
                for row in conn.execute(text("PRAGMA table_info(orders)")).fetchall()
            }
            for col_name, col_def in order_migrations.items():
                if col_name not in existing_cols:
                    conn.execute(
                        text(f"ALTER TABLE orders ADD COLUMN {col_name} {col_def}")
                    )
