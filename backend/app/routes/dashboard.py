"""Dashboard metrics, customers, simulated broadcast logs, and sales reports."""

from typing import List

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session, joinedload

from app.database.session import get_db
from app.models.models import BroadcastLog, Customer, ShopSettings
from app.schemas.schemas import (
    BroadcastLogOut,
    CustomerCreate,
    CustomerOut,
    DashboardStatsResponse,
    SalesReportResponse,
    ShopSettingsOut,
    ShopSettingsUpdate,
)
from app.services.stats_service import compute_dashboard_stats, compute_sales_report

router = APIRouter(tags=["dashboard"])


@router.get("/api/dashboard/stats", response_model=DashboardStatsResponse)
def get_dashboard_stats(db: Session = Depends(get_db)) -> DashboardStatsResponse:
    """Return live dashboard overview statistics from SQLite."""
    return compute_dashboard_stats(db)


@router.get("/api/reports/sales", response_model=SalesReportResponse)
def get_sales_report(db: Session = Depends(get_db)) -> SalesReportResponse:
    """Return sales breakdown and top-selling products."""
    return compute_sales_report(db)


@router.get("/api/customers", response_model=List[CustomerOut])
def list_customers(db: Session = Depends(get_db)) -> List[CustomerOut]:
    """List saved customers with their order count and total spend."""
    customers = (
        db.query(Customer)
        .options(joinedload(Customer.orders))
        .order_by(Customer.name.asc())
        .all()
    )
    results: List[CustomerOut] = []
    for c in customers:
        valid_orders = [o for o in c.orders if o.status != "rejected"]
        results.append(
            CustomerOut(
                id=c.id,
                name=c.name,
                phone=c.phone,
                preferred_language=c.preferred_language,
                notes=c.notes,
                order_count=len(valid_orders),
                total_spent=round(sum(o.total_amount for o in valid_orders), 2),
                created_at=c.created_at,
            )
        )
    return results


@router.post("/api/customers", response_model=CustomerOut, status_code=status.HTTP_201_CREATED)
def create_customer(payload: CustomerCreate, db: Session = Depends(get_db)) -> CustomerOut:
    """Add a new neighbourhood customer."""
    customer = Customer(
        name=payload.name.strip(),
        phone=payload.phone.strip(),
        preferred_language=payload.preferred_language.strip().lower(),
        notes=payload.notes.strip(),
    )
    db.add(customer)
    db.commit()
    db.refresh(customer)
    return CustomerOut(
        id=customer.id,
        name=customer.name,
        phone=customer.phone,
        preferred_language=customer.preferred_language,
        notes=customer.notes,
        order_count=0,
        total_spent=0.0,
        created_at=customer.created_at,
    )


@router.get("/api/broadcasts", response_model=List[BroadcastLogOut])
def list_broadcasts(db: Session = Depends(get_db)) -> List[BroadcastLog]:
    """Return recent simulated customer price-list broadcasts."""
    return (
        db.query(BroadcastLog)
        .order_by(BroadcastLog.created_at.desc(), BroadcastLog.id.desc())
        .limit(20)
        .all()
    )


@router.get("/api/settings", response_model=ShopSettingsOut)
def get_shop_settings(db: Session = Depends(get_db)) -> ShopSettings:
    """Return persisted storefront branding and voice preferences."""
    settings = db.query(ShopSettings).first()
    if settings is None:
        settings = ShopSettings(
            shop_name="Awaaz Dukaan",
            owner_name="Store Owner",
            default_language="hi",
            voice_replies_enabled=True,
        )
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


@router.put("/api/settings", response_model=ShopSettingsOut)
def update_shop_settings(
    payload: ShopSettingsUpdate, db: Session = Depends(get_db)
) -> ShopSettings:
    """Update configurable storefront branding and voice preferences."""
    settings = db.query(ShopSettings).first()
    if settings is None:
        settings = ShopSettings()
        db.add(settings)

    settings.shop_name = payload.shop_name.strip()
    settings.owner_name = payload.owner_name.strip()
    settings.default_language = payload.default_language
    settings.voice_replies_enabled = payload.voice_replies_enabled
    db.commit()
    db.refresh(settings)
    return settings
