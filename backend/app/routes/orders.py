"""Customer order management and automatic bill calculation routes."""

from datetime import datetime, timezone
from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.database.session import get_db
from app.models.models import Order, ShopSettings
from app.schemas.schemas import (
    DemoQrPayloadOut,
    OrderCreate,
    OrderOut,
    OrderStatusUpdate,
)
from app.services.transaction_service import execute_order_creation

router = APIRouter(prefix="/api/orders", tags=["orders"])

DEMO_UPI_ID = "awaazdukaan@demo"
DEMO_DISCLAIMER = "DEMO PAYMENT — NO REAL MONEY TRANSFERRED"
DEMO_PAYMENT_METHOD = "UPI (Demo)"


def _get_order_or_404(order_id: int, db: Session) -> Order:
    order = (
        db.query(Order)
        .options(joinedload(Order.items))
        .filter(Order.id == order_id)
        .first()
    )
    if not order:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Order not found."
        )
    return order


def _build_demo_qr_payload(order: Order, shop_name: str) -> str:
    """Return a clearly non-payable demo QR payload (never a real upi:// payment URI)."""
    amount_str = f"{round(float(order.total_amount), 2):.2f}"
    safe_shop = " ".join((shop_name or "Awaaz Dukaan").split())
    return (
        f"AWAAZ-DUKAAN-DEMO-PAYMENT|ORDER:{order.id}|"
        f"AMOUNT:INR_{amount_str}|UPI:{DEMO_UPI_ID}|"
        f"MERCHANT:{safe_shop}|DEMO_ONLY_NO_REAL_MONEY"
    )


@router.get("", response_model=List[OrderOut])
def list_orders(
    status_filter: Optional[str] = None, db: Session = Depends(get_db)
) -> List[Order]:
    """List orders newest-first, optionally filtered by status."""
    query = db.query(Order).options(joinedload(Order.items))
    if status_filter and status_filter != "all":
        query = query.filter(Order.status == status_filter)
    return query.order_by(Order.created_at.desc(), Order.id.desc()).all()


@router.post("", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
def create_order(payload: OrderCreate, db: Session = Depends(get_db)) -> Order:
    """Create an order and automatically compute line subtotals and grand total."""
    try:
        return execute_order_creation(db, payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.put("/{order_id}/status", response_model=OrderOut)
def update_order_status(
    order_id: int, payload: OrderStatusUpdate, db: Session = Depends(get_db)
) -> Order:
    """Confirm, reject, or flag an order for shopkeeper review."""
    order = (
        db.query(Order)
        .options(joinedload(Order.items))
        .filter(Order.id == order_id)
        .first()
    )
    if not order:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Order not found."
        )

    if payload.status == "confirmed" and any(
        item.needs_clarification for item in order.items
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot confirm an incomplete order while items need clarification.",
        )

    order.status = payload.status
    if payload.notes is not None:
        order.notes = payload.notes.strip()

    db.commit()
    db.refresh(order)
    return order


@router.get("/{order_id}/demo-qr", response_model=DemoQrPayloadOut)
def get_order_demo_qr(
    order_id: int, db: Session = Depends(get_db)
) -> DemoQrPayloadOut:
    """Return dynamic, non-payable simulated UPI QR details for a confirmed order."""
    order = _get_order_or_404(order_id, db)
    if order.status != "confirmed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Demo QR payment is only available after the order is confirmed.",
        )

    settings = db.query(ShopSettings).first()
    shop_name = (settings.shop_name if settings and settings.shop_name else "Awaaz Dukaan").strip()
    return DemoQrPayloadOut(
        order_id=order.id,
        order_status=order.status,
        shop_name=shop_name,
        amount=round(float(order.total_amount), 2),
        upi_id=DEMO_UPI_ID,
        payment_label="UPI Payment (Demo)",
        instruction="Scan this QR code using any UPI app",
        disclaimer=DEMO_DISCLAIMER,
        is_demo=True,
        is_real_upi_uri=False,
        qr_payload=_build_demo_qr_payload(order, shop_name),
    )


@router.post("/{order_id}/demo-payment", response_model=OrderOut)
def simulate_order_demo_payment(
    order_id: int, db: Session = Depends(get_db)
) -> Order:
    """Record a simulated demo UPI payment without changing confirmed order status or charging real funds."""
    order = _get_order_or_404(order_id, db)
    if order.status != "confirmed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Order must be confirmed before simulating demo payment.",
        )

    if order.payment_status != "demo_paid":
        order.payment_status = "demo_paid"
        order.payment_method = DEMO_PAYMENT_METHOD
        order.payment_upi_id = DEMO_UPI_ID
        order.payment_reference = f"DEMO-TXN-{order.id:04d}-{uuid.uuid4().hex[:8].upper()}"
        order.paid_amount = round(float(order.total_amount), 2)
        order.paid_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(order)

    return order
