"""Shared validated DB transaction helpers for price confirmations and order creation."""

import json
from typing import List, Optional, Tuple

from sqlalchemy.orm import Session, joinedload

from app.models.models import BroadcastLog, Customer, Order, OrderItem, Product, ShopSettings
from app.schemas.schemas import OrderCreate, PriceConfirmItem


def format_broadcast_message(
    language: str, products: List[Product], shop_name: str
) -> str:
    """Format a localized simulated price-list broadcast message."""
    items_str = ", ".join(
        f"{p.name} ₹{int(p.price) if float(p.price).is_integer() else p.price}/{p.unit}"
        for p in products
    )
    if language == "en":
        return f"{shop_name} today's prices: {items_str}."
    if language == "kn":
        return f"{shop_name} ಇವತ್ತಿನ ದರಗಳು: {items_str}."
    if language == "ta":
        return f"{shop_name} இன்றைய விலைகள்: {items_str}."
    return f"{shop_name} आज के ताज़ा दाम: {items_str}."


def execute_price_confirmation(
    db: Session,
    items: List[PriceConfirmItem],
    language: str,
    broadcast_to_customers: bool = True,
) -> Tuple[List[Product], Optional[BroadcastLog]]:
    """Persist confirmed shopkeeper price updates and optionally log a simulated broadcast."""
    updated_products: List[Product] = []

    for item in items:
        product = None
        if item.product_id is not None:
            product = db.query(Product).filter(Product.id == item.product_id).first()
        if product is None:
            candidate_key = item.product_name.strip().lower()
            product = (
                db.query(Product)
                .filter(Product.name.ilike(item.product_name.strip()))
                .first()
            )
            if product is None:
                for existing in db.query(Product).all():
                    alias_tokens = {existing.name.strip().lower()}
                    if existing.local_names:
                        alias_tokens.update(
                            a.strip().lower()
                            for a in existing.local_names.split(",")
                            if a.strip()
                        )
                    if candidate_key in alias_tokens:
                        product = existing
                        break

        if product is not None:
            product.price = round(item.price, 2)
            product.unit = item.unit.strip().lower()
            product.is_active = True
            if item.spoken_name:
                existing_aliases = {
                    a.strip().lower()
                    for a in product.local_names.split(",")
                    if a.strip()
                }
                if item.spoken_name.strip().lower() not in existing_aliases:
                    existing_aliases.add(item.spoken_name.strip().lower())
                    product.local_names = ",".join(sorted(existing_aliases))
        else:
            aliases = {item.product_name.strip().lower()}
            if item.spoken_name:
                aliases.add(item.spoken_name.strip().lower())
            product = Product(
                name=item.product_name.strip().title(),
                local_names=",".join(sorted(aliases)),
                price=round(item.price, 2),
                unit=item.unit.strip().lower(),
                category="Vegetables",
                is_active=True,
            )
            db.add(product)
            db.flush()

        updated_products.append(product)

    broadcast_log = None
    if broadcast_to_customers:
        customers = db.query(Customer).order_by(Customer.id.asc()).all()
        shop_settings = db.query(ShopSettings).first()
        shop_name = shop_settings.shop_name if shop_settings else "Awaaz Dukaan"
        message = format_broadcast_message(language, updated_products, shop_name)
        snapshot = [
            {"id": p.id, "name": p.name, "price": p.price, "unit": p.unit}
            for p in updated_products
        ]
        broadcast_log = BroadcastLog(
            message=message,
            language=language,
            product_snapshot=json.dumps(snapshot),
            recipient_count=len(customers),
            recipients_summary=json.dumps([c.name for c in customers]),
        )
        db.add(broadcast_log)

    db.commit()
    for p in updated_products:
        db.refresh(p)
    if broadcast_log is not None:
        db.refresh(broadcast_log)

    return updated_products, broadcast_log


def execute_order_creation(db: Session, payload: OrderCreate) -> Order:
    """Create an order and automatically compute line subtotals and grand total."""
    customer_id = payload.customer_id
    customer_name = payload.customer_name.strip()

    if customer_id is None and customer_name:
        matched_customer = (
            db.query(Customer).filter(Customer.name.ilike(customer_name)).first()
        )
        if matched_customer:
            customer_id = matched_customer.id
            customer_name = matched_customer.name

    order_items: List[OrderItem] = []
    total_amount = 0.0
    any_needs_clarification = False

    for item_in in payload.items:
        product: Optional[Product] = None
        if item_in.product_id is not None:
            product = db.query(Product).filter(Product.id == item_in.product_id).first()
        if product is None:
            product = (
                db.query(Product)
                .filter(Product.name.ilike(item_in.product_name.strip()))
                .first()
            )

        resolved_name = product.name if product else item_in.product_name.strip()
        resolved_unit = (
            item_in.unit.strip().lower()
            if item_in.unit
            else (product.unit if product else "kg")
        )

        if item_in.unit_price is not None and item_in.unit_price > 0:
            resolved_price = round(item_in.unit_price, 2)
        elif product is not None:
            resolved_price = round(product.price, 2)
        else:
            resolved_price = 0.0

        needs_clarification = item_in.needs_clarification or (
            product is None and resolved_price <= 0
        )
        if needs_clarification:
            any_needs_clarification = True

        subtotal = round(item_in.quantity * resolved_price, 2)
        total_amount += subtotal

        order_items.append(
            OrderItem(
                product_id=product.id if product else None,
                product_name=resolved_name,
                quantity=item_in.quantity,
                unit=resolved_unit,
                unit_price=resolved_price,
                subtotal=subtotal,
                needs_clarification=needs_clarification,
            )
        )

    resolved_status = payload.status
    if any_needs_clarification and resolved_status == "confirmed":
        raise ValueError(
            "Incomplete orders requiring clarification cannot be confirmed as complete bills."
        )
    if resolved_status is None:
        resolved_status = "needs_review" if any_needs_clarification else "pending"

    order = Order(
        customer_id=customer_id,
        customer_name=customer_name,
        status=resolved_status,
        total_amount=round(total_amount, 2),
        raw_transcript=payload.raw_transcript.strip(),
        notes=payload.notes.strip(),
        items=order_items,
    )
    db.add(order)
    db.commit()
    db.refresh(order)
    return (
        db.query(Order)
        .options(joinedload(Order.items))
        .filter(Order.id == order.id)
        .first()
    )
