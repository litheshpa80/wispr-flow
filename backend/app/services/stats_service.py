"""Dashboard and sales reporting calculations backed by SQLite."""

from datetime import datetime, timezone
from typing import Dict, List

from sqlalchemy.orm import Session

from app.models.models import Customer, Order, Product
from app.schemas.schemas import DashboardStatsResponse, ProductSalesRow, SalesReportResponse


def _is_today_utc(dt: datetime) -> bool:
    """Return True when timestamp falls on the current UTC/local date."""
    now_local = datetime.now().astimezone()
    if dt.tzinfo is None:
        dt_aware = dt.replace(tzinfo=timezone.utc).astimezone()
    else:
        dt_aware = dt.astimezone()
    return dt_aware.date() == now_local.date()


def compute_dashboard_stats(db: Session) -> DashboardStatsResponse:
    """Compute real-time dashboard metrics from the database."""
    all_orders: List[Order] = db.query(Order).all()
    today_orders = [o for o in all_orders if _is_today_utc(o.created_at)]

    active_orders_today = [o for o in today_orders if o.status != "rejected"]
    total_orders_today = len(active_orders_today)
    total_revenue_today = round(sum(o.total_amount for o in active_orders_today), 2)
    confirmed_orders_today = sum(1 for o in today_orders if o.status == "confirmed")

    pending_orders = db.query(Order).filter(Order.status == "pending").count()
    needs_review_orders = db.query(Order).filter(Order.status == "needs_review").count()
    active_products = db.query(Product).filter(Product.is_active.is_(True)).count()
    total_customers = db.query(Customer).count()

    revenue_display = (
        int(total_revenue_today)
        if float(total_revenue_today).is_integer()
        else round(total_revenue_today, 2)
    )
    order_word = "order" if total_orders_today == 1 else "orders"
    daily_summary_text = f"{total_orders_today} new {order_word}, {revenue_display} rupees total."
    voice_summary_text = (
        f"आज {total_orders_today} नए ऑर्डर आए हैं, "
        f"कुल {revenue_display} रुपये। {pending_orders} पेंडिंग हैं।"
    )

    return DashboardStatsResponse(
        total_orders_today=total_orders_today,
        total_revenue_today=total_revenue_today,
        active_products=active_products,
        pending_orders=pending_orders,
        confirmed_orders_today=confirmed_orders_today,
        needs_review_orders=needs_review_orders,
        total_customers=total_customers,
        daily_summary_text=daily_summary_text,
        voice_summary_text=voice_summary_text,
    )


def compute_sales_report(db: Session) -> SalesReportResponse:
    """Compute sales breakdown and top-selling products from persisted orders."""
    orders: List[Order] = db.query(Order).all()

    status_breakdown: Dict[str, int] = {
        "pending": 0,
        "confirmed": 0,
        "needs_review": 0,
        "rejected": 0,
    }
    confirmed_revenue = 0.0
    pending_revenue = 0.0
    total_revenue_all_time = 0.0
    product_agg: Dict[str, Dict] = {}

    for order in orders:
        status_breakdown[order.status] = status_breakdown.get(order.status, 0) + 1
        if order.status != "rejected":
            total_revenue_all_time += order.total_amount
        if order.status == "confirmed":
            confirmed_revenue += order.total_amount
        elif order.status in ("pending", "needs_review"):
            pending_revenue += order.total_amount

        if order.status == "rejected":
            continue

        for item in order.items:
            key = f"{item.product_name}::{item.unit}"
            if key not in product_agg:
                product_agg[key] = {
                    "product_name": item.product_name,
                    "unit": item.unit,
                    "total_quantity": 0.0,
                    "total_revenue": 0.0,
                    "order_ids": set(),
                }
            product_agg[key]["total_quantity"] += item.quantity
            product_agg[key]["total_revenue"] += item.subtotal
            product_agg[key]["order_ids"].add(order.id)

    top_products = [
        ProductSalesRow(
            product_name=entry["product_name"],
            unit=entry["unit"],
            total_quantity=round(entry["total_quantity"], 2),
            total_revenue=round(entry["total_revenue"], 2),
            order_count=len(entry["order_ids"]),
        )
        for entry in sorted(
            product_agg.values(), key=lambda x: x["total_revenue"], reverse=True
        )
    ]

    return SalesReportResponse(
        total_revenue_all_time=round(total_revenue_all_time, 2),
        confirmed_revenue=round(confirmed_revenue, 2),
        pending_revenue=round(pending_revenue, 2),
        total_orders=len(orders),
        status_breakdown=status_breakdown,
        top_products=top_products,
    )
