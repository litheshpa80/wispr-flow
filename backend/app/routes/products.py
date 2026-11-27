"""Product catalog CRUD routes."""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.models import Product
from app.schemas.schemas import ProductCreate, ProductOut, ProductUpdate

router = APIRouter(prefix="/api/products", tags=["products"])


@router.get("", response_model=List[ProductOut])
def list_products(
    active_only: Optional[bool] = None, db: Session = Depends(get_db)
) -> List[Product]:
    """Return all products ordered by name."""
    query = db.query(Product)
    if active_only is True:
        query = query.filter(Product.is_active.is_(True))
    return query.order_by(Product.name.asc()).all()


@router.post("", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
def create_product(payload: ProductCreate, db: Session = Depends(get_db)) -> Product:
    """Create a new product in the storefront catalog."""
    existing = (
        db.query(Product).filter(Product.name.ilike(payload.name.strip())).first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Product '{payload.name}' already exists.",
        )

    local_names = payload.local_names.strip()
    if not local_names:
        local_names = payload.name.strip().lower()

    product = Product(
        name=payload.name.strip(),
        local_names=local_names,
        price=round(payload.price, 2),
        unit=payload.unit.strip().lower(),
        category=payload.category.strip(),
        is_active=payload.is_active,
    )
    db.add(product)
    db.commit()
    db.refresh(product)
    return product


@router.put("/{product_id}", response_model=ProductOut)
def update_product(
    product_id: int, payload: ProductUpdate, db: Session = Depends(get_db)
) -> Product:
    """Update an existing product's price, unit, aliases, or active state."""
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Product not found."
        )

    if payload.name is not None:
        new_name = payload.name.strip()
        duplicate = (
            db.query(Product)
            .filter(Product.name.ilike(new_name), Product.id != product_id)
            .first()
        )
        if duplicate:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Another product named '{new_name}' already exists.",
            )
        product.name = new_name

    if payload.local_names is not None:
        product.local_names = payload.local_names.strip()
    if payload.price is not None:
        product.price = round(payload.price, 2)
    if payload.unit is not None:
        product.unit = payload.unit.strip().lower()
    if payload.category is not None:
        product.category = payload.category.strip()
    if payload.is_active is not None:
        product.is_active = payload.is_active

    db.commit()
    db.refresh(product)
    return product


@router.delete("/{product_id}", status_code=status.HTTP_200_OK)
def delete_product(product_id: int, db: Session = Depends(get_db)) -> dict:
    """Delete a product from the catalog."""
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Product not found."
        )

    deleted_name = product.name
    db.delete(product)
    db.commit()
    return {"deleted": True, "id": product_id, "name": deleted_name}
