"""Customer order management and automatic bill calculation routes."""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.database.session import get_db
from app.models.models import Order
from app.schemas.schemas import OrderCreate, OrderOut, OrderStatusUpdate
from app.services.transaction_service import execute_order_creation

router = APIRouter(prefix="/api/orders", tags=["orders"])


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
