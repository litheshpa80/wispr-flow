"""Safe demo database seed and reset utility for Awaaz Dukaan.

Never overwrites an existing non-empty database without explicit approval
(`--confirm-reset` flag plus interactive confirmation unless `--force` is passed).
Creates a timestamped `.bak` copy before resetting.
"""

import argparse
from datetime import datetime
import os
from pathlib import Path
import shutil
import sys

# Ensure backend root is on sys.path when executed directly
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database.session import DATABASE_URL, SessionLocal, engine, init_db  # noqa: E402
from app.models.models import Base, Order, Product  # noqa: E402
from app.services.seed_service import seed_initial_data  # noqa: E402


def _resolve_sqlite_path(db_url: str) -> Path | None:
    if db_url.startswith("sqlite:///"):
        raw = db_url.replace("sqlite:///", "", 1)
        if raw != ":memory:":
            return Path(raw)
    return None


def safe_reset_demo_db(
    confirm_reset: bool = False,
    non_interactive: bool = False,
    create_backup: bool = True,
) -> dict:
    """Safely seed an empty DB, or reset an existing DB only with explicit approval."""
    init_db()
    db = SessionLocal()
    try:
        existing_products = db.query(Product).count()
        existing_orders = db.query(Order).count()
    finally:
        db.close()

    has_existing_data = existing_products > 0 or existing_orders > 0

    if not has_existing_data:
        db = SessionLocal()
        try:
            seed_initial_data(db)
            return {
                "status": "seeded_fresh",
                "products": db.query(Product).count(),
                "orders": db.query(Order).count(),
                "backup_path": None,
            }
        finally:
            db.close()

    if not confirm_reset:
        return {
            "status": "aborted_existing_data",
            "products": existing_products,
            "orders": existing_orders,
            "backup_path": None,
        }

    if not non_interactive:
        answer = input(
            f"Database already contains {existing_products} products and {existing_orders} orders.\n"
            "Type RESET to confirm backing up and resetting to clean demo data: "
        ).strip()
        if answer != "RESET":
            return {
                "status": "aborted_by_user",
                "products": existing_products,
                "orders": existing_orders,
                "backup_path": None,
            }

    backup_path_str = None
    sqlite_path = _resolve_sqlite_path(DATABASE_URL)
    if create_backup and sqlite_path and sqlite_path.exists():
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_path = sqlite_path.with_suffix(f".{stamp}.bak")
        shutil.copy2(sqlite_path, backup_path)
        backup_path_str = str(backup_path)

    Base.metadata.drop_all(bind=engine)
    init_db()

    db = SessionLocal()
    try:
        seed_initial_data(db)
        return {
            "status": "reset_completed",
            "products": db.query(Product).count(),
            "orders": db.query(Order).count(),
            "backup_path": backup_path_str,
        }
    finally:
        db.close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Safely seed or reset the Awaaz Dukaan demo SQLite database."
    )
    parser.add_argument(
        "--confirm-reset",
        action="store_true",
        help="Explicitly approve overwriting an existing non-empty database.",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip interactive RESET prompt when --confirm-reset is supplied.",
    )
    args = parser.parse_args()

    result = safe_reset_demo_db(
        confirm_reset=args.confirm_reset,
        non_interactive=args.yes,
    )

    status = result["status"]
    if status == "aborted_existing_data":
        print(
            f"[SAFE ABORT] Existing database has {result['products']} products and "
            f"{result['orders']} orders. No changes were made.\n"
            "Pass --confirm-reset to explicitly reset (a .bak backup will be created first)."
        )
        return 1

    if status == "aborted_by_user":
        print("[SAFE ABORT] Confirmation text did not match 'RESET'. No changes were made.")
        return 1

    if status == "seeded_fresh":
        print(
            f"[OK] Seeded empty database with {result['products']} products and "
            f"{result['orders']} sample orders."
        )
        return 0

    print(
        f"[OK] Demo database reset complete ({result['products']} products, "
        f"{result['orders']} sample orders). Backup: {result['backup_path'] or 'N/A'}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
