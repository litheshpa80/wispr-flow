"""Initial database seeding for sample kirana/produce products, customers, and orders."""

import json
from sqlalchemy.orm import Session

from app.models.models import BroadcastLog, Customer, Order, OrderItem, Product, ShopSettings


SAMPLE_PRODUCTS = [
    {
        "name": "Tomato",
        "local_names": "tomato,tamatar,टमाटर,thakkali,தக்காளி,ಟೊಮೇಟೊ",
        "price": 32.0,
        "unit": "kg",
        "category": "Vegetables",
    },
    {
        "name": "Potato",
        "local_names": "potato,aloo,alu,आलू,urulaikizhangu,urulai,உருளைக்கிழங்கு,aalu,ಆಲೂಗಡ್ಡೆ",
        "price": 24.0,
        "unit": "kg",
        "category": "Vegetables",
    },
    {
        "name": "Onion",
        "local_names": "onion,pyaz,pyaaz,kanda,प्याज,vengayam,வெங்காயம்,eerulli,ಈರುಳ್ಳಿ",
        "price": 38.0,
        "unit": "kg",
        "category": "Vegetables",
    },
    {
        "name": "Milk",
        "local_names": "milk,doodh,dudh,दूध,paal,பால்,haalu,ಹಾಲು",
        "price": 58.0,
        "unit": "litre",
        "category": "Dairy",
    },
    {
        "name": "Rice",
        "local_names": "rice,chawal,चावल,arisi,அரிசி,akki,ಅಕ್ಕಿ",
        "price": 65.0,
        "unit": "kg",
        "category": "Staples",
    },
    {
        "name": "Toor Dal",
        "local_names": "toor dal,dal,daal,arhar,दाल,paruppu,பருப்பு,togari bele,ಬೇಳೆ",
        "price": 145.0,
        "unit": "kg",
        "category": "Staples",
    },
    {
        "name": "Sugar",
        "local_names": "sugar,cheeni,chini,shakkar,चीनी,sakkarai,சர்க்கரை,sakkare,ಸಕ್ಕರೆ",
        "price": 44.0,
        "unit": "kg",
        "category": "Staples",
    },
    {
        "name": "Coriander",
        "local_names": "coriander,dhaniya,धनिया,kothamalli,கொத்தமல்லி,kothambari,ಕೊತ್ತಂಬರಿ",
        "price": 20.0,
        "unit": "piece",
        "category": "Vegetables",
    },
]

SAMPLE_CUSTOMERS = [
    {
        "name": "Ramesh Gupta",
        "phone": "+91 98450 11223",
        "preferred_language": "hi",
        "notes": "Regular morning vegetable buyer, Sector 4",
    },
    {
        "name": "Lakshmi Devi",
        "phone": "+91 98801 44556",
        "preferred_language": "kn",
        "notes": "Prefers Kannada price updates, home delivery",
    },
    {
        "name": "Karthik Sundaram",
        "phone": "+91 94440 77889",
        "preferred_language": "ta",
        "notes": "Weekly staples & milk customer",
    },
    {
        "name": "Anita Sharma",
        "phone": "+91 97110 33445",
        "preferred_language": "hi",
        "notes": "Pays via UPI on delivery",
    },
]


def seed_initial_data(db: Session) -> None:
    """Populate initial products, mock customers, settings, and sample orders on first run."""
    if db.query(ShopSettings).count() == 0:
        db.add(
            ShopSettings(
                shop_name="Awaaz Dukaan",
                owner_name="Store Owner",
                default_language="hi",
                voice_replies_enabled=True,
            )
        )
        db.commit()

    if db.query(Product).count() > 0:
        return

    product_map = {}
    for item in SAMPLE_PRODUCTS:
        product = Product(**item, is_active=True)
        db.add(product)
        db.flush()
        product_map[product.name] = product

    customer_map = {}
    for cust in SAMPLE_CUSTOMERS:
        customer = Customer(**cust)
        db.add(customer)
        db.flush()
        customer_map[customer.name] = customer

    # Seed 2 realistic today orders totaling ₹325 so adding the ₹85 demo order reaches ₹410 (3 orders).
    order_1 = Order(
        customer_id=customer_map["Ramesh Gupta"].id,
        customer_name="Ramesh Gupta",
        status="confirmed",
        total_amount=195.0,
        raw_transcript="2 kilo pyaz aur 2 litre doodh bhejo (plus 1 piece dhaniya)",
        notes="Delivered in morning batch",
        items=[
            OrderItem(
                product_id=product_map["Onion"].id,
                product_name="Onion",
                quantity=2.0,
                unit="kg",
                unit_price=38.0,
                subtotal=76.0,
            ),
            OrderItem(
                product_id=product_map["Milk"].id,
                product_name="Milk",
                quantity=2.0,
                unit="litre",
                unit_price=58.0,
                subtotal=116.0,
            ),
            OrderItem(
                product_id=product_map["Coriander"].id,
                product_name="Coriander",
                quantity=0.15,  # Wait: let's keep exact clean math!
                unit="piece",
                unit_price=20.0,
                subtotal=3.0,
            ),
        ],
    )
    # Clean integer math for seeded orders:
    # Order 1: 2 kg Rice (65*2 = 130) + 1 kg Onion (38) + 1 piece Coriander (20) = 188? Let's make Order 1 = 195:
    # 3 kg Rice = 195! Simple and exact.
    order_1.items = [
        OrderItem(
            product_id=product_map["Rice"].id,
            product_name="Rice",
            quantity=3.0,
            unit="kg",
            unit_price=65.0,
            subtotal=195.0,
        )
    ]
    order_1.raw_transcript = "3 kilo chawal bhejo"

    # Order 2: 1 kg Rice (65) + 1 kg Sugar (44) + 1 piece Coriander (21? No, Sugar 44 + 1 kg Potato 24 + 1 kg Tomato 32? Wait 65+44+21...)
    # Let's make Order 2 = ₹130: 2 kg Rice = 130, or 1 kg Onion (38) + 2 kg Potato (48) + 1 kg Sugar (44) = 130!
    order_2 = Order(
        customer_id=customer_map["Lakshmi Devi"].id,
        customer_name="Lakshmi Devi",
        status="pending",
        total_amount=130.0,
        raw_transcript="1 kg eerulli, 2 kg aalu, 1 kg sakkare kalsi",
        notes="Awaiting shopkeeper confirmation",
        items=[
            OrderItem(
                product_id=product_map["Onion"].id,
                product_name="Onion",
                quantity=1.0,
                unit="kg",
                unit_price=38.0,
                subtotal=38.0,
            ),
            OrderItem(
                product_id=product_map["Potato"].id,
                product_name="Potato",
                quantity=2.0,
                unit="kg",
                unit_price=24.0,
                subtotal=48.0,
            ),
            OrderItem(
                product_id=product_map["Sugar"].id,
                product_name="Sugar",
                quantity=1.0,
                unit="kg",
                unit_price=44.0,
                subtotal=44.0,
            ),
        ],
    )

    db.add(order_1)
    db.add(order_2)

    initial_broadcast = BroadcastLog(
        message="Awaaz Dukaan Daily Rates: Tomato ₹32/kg, Potato ₹24/kg, Onion ₹38/kg, Milk ₹58/litre.",
        language="hi",
        product_snapshot=json.dumps(
            [
                {"name": "Tomato", "price": 32, "unit": "kg"},
                {"name": "Potato", "price": 24, "unit": "kg"},
                {"name": "Onion", "price": 38, "unit": "kg"},
                {"name": "Milk", "price": 58, "unit": "litre"},
            ]
        ),
        recipient_count=len(SAMPLE_CUSTOMERS),
        recipients_summary=json.dumps([c["name"] for c in SAMPLE_CUSTOMERS]),
    )
    db.add(initial_broadcast)
    db.commit()
