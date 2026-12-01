"""Pydantic request and response schemas for Awaaz Dukaan."""

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


LanguageCode = Literal["hi", "kn", "ta", "en"]
UnitType = Literal["kg", "piece", "litre"]
OrderStatus = Literal["pending", "confirmed", "rejected", "needs_review"]
DemoPaymentStatus = Literal["unpaid", "demo_paid"]


class ProductBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    local_names: str = Field(default="", max_length=500)
    price: float = Field(..., gt=0)
    unit: str = Field(default="kg", min_length=1, max_length=30)
    category: str = Field(default="Vegetables", min_length=1, max_length=60)
    is_active: bool = True


class ProductCreate(ProductBase):
    pass


class ProductUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    local_names: Optional[str] = Field(default=None, max_length=500)
    price: Optional[float] = Field(default=None, gt=0)
    unit: Optional[str] = Field(default=None, min_length=1, max_length=30)
    category: Optional[str] = Field(default=None, min_length=1, max_length=60)
    is_active: Optional[bool] = None


class ProductOut(ProductBase):
    id: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CustomerBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    phone: str = Field(..., min_length=5, max_length=30)
    preferred_language: str = Field(default="hi", max_length=10)
    notes: str = Field(default="", max_length=255)


class CustomerCreate(CustomerBase):
    pass


class CustomerOut(CustomerBase):
    id: int
    order_count: int = 0
    total_spent: float = 0.0
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OrderItemCreate(BaseModel):
    product_id: Optional[int] = None
    product_name: str = Field(..., min_length=1, max_length=120)
    quantity: float = Field(..., gt=0)
    unit: Optional[str] = None
    unit_price: Optional[float] = Field(default=None, ge=0)
    needs_clarification: bool = False


class OrderItemOut(BaseModel):
    id: int
    product_id: Optional[int]
    product_name: str
    quantity: float
    unit: str
    unit_price: float
    subtotal: float
    needs_clarification: bool

    model_config = ConfigDict(from_attributes=True)


class OrderCreate(BaseModel):
    customer_id: Optional[int] = None
    customer_name: str = Field(default="Walk-in Customer", min_length=1, max_length=120)
    items: List[OrderItemCreate] = Field(..., min_length=1)
    raw_transcript: str = ""
    notes: str = ""
    status: Optional[OrderStatus] = None


class OrderStatusUpdate(BaseModel):
    status: OrderStatus
    notes: Optional[str] = None


class OrderOut(BaseModel):
    id: int
    customer_id: Optional[int]
    customer_name: str
    status: str
    total_amount: float
    raw_transcript: str
    notes: str
    payment_status: str = "unpaid"
    payment_method: str = ""
    payment_reference: str = ""
    payment_upi_id: str = ""
    paid_amount: Optional[float] = None
    paid_at: Optional[datetime] = None
    items: List[OrderItemOut]
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DemoQrPayloadOut(BaseModel):
    order_id: int
    order_status: str
    shop_name: str
    amount: float
    upi_id: str
    payment_label: str
    instruction: str
    disclaimer: str
    is_demo: bool = True
    is_real_upi_uri: bool = False
    qr_payload: str


class ExtractedPriceItem(BaseModel):
    product_id: Optional[int] = None
    product_name: str
    spoken_name: str
    price: float
    unit: str = "kg"
    previous_price: Optional[float] = None
    is_new_product: bool = False
    confidence: float = 1.0
    match_type: Literal["exact", "phonetic", "fuzzy", "new_product"] = "exact"


class ExtractedOrderItem(BaseModel):
    product_id: Optional[int] = None
    product_name: str
    spoken_name: str
    quantity: float
    unit: str
    unit_price: float
    subtotal: float
    is_available: bool = True
    confidence: float = 1.0
    match_type: Literal["exact", "phonetic", "fuzzy"] = "exact"


class AmbiguousItem(BaseModel):
    spoken_text: str
    reason: str
    suggested_product: Optional[str] = None
    suggested_product_id: Optional[int] = None
    suggested_price: Optional[float] = None
    suggested_quantity: Optional[float] = None
    suggested_unit: Optional[str] = None
    confidence: float = 0.0
    missing_field: Literal["price", "quantity", "product", "unknown_item", "new_product_approval"]


class VoicePendingContext(BaseModel):
    action_type: Literal[
        "price_update",
        "place_order",
        "approve_new_product",
        "clarify_uncertain_item",
    ]
    extracted_prices: List[ExtractedPriceItem] = []
    extracted_orders: List[ExtractedOrderItem] = []
    ambiguous_items: List[AmbiguousItem] = []
    customer_name: str = "Walk-in Customer"
    raw_transcript: str = ""


class VoiceProcessRequest(BaseModel):
    transcript: str = Field(..., min_length=1, max_length=1000)
    language: LanguageCode = "hi"
    role: Literal["auto", "shopkeeper", "customer"] = "auto"
    customer_name: Optional[str] = None
    clarification_attempt: int = Field(default=0, ge=0, le=5)
    audio_source: Literal[
        "browser_stt", "simulated", "text_fallback", "whisper_local", "whisper_stub"
    ] = "simulated"
    session_id: Optional[str] = None
    pending_context: Optional[VoicePendingContext] = None
    transcription_confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)


class VoiceProcessResponse(BaseModel):
    intent: Literal[
        "price_update",
        "place_order",
        "daily_summary",
        "voice_confirmed",
        "voice_cancelled",
        "unknown",
    ]
    language: str
    transcript: str
    normalized_transcript: str
    speech_engine: str
    transcription_confidence: Optional[float] = None
    low_transcription_confidence: bool = False
    extracted_prices: List[ExtractedPriceItem] = []
    extracted_orders: List[ExtractedOrderItem] = []
    ambiguous_items: List[AmbiguousItem] = []
    calculated_total: float = 0.0
    confirmation_prompt: str
    voice_reply: str
    tts_text: str = ""
    requires_confirmation: bool = True
    needs_clarification: bool = False
    mark_for_review: bool = False
    customer_name: str = "Walk-in Customer"
    summary_stats: Optional[dict] = None
    conversation_state: Literal[
        "idle",
        "awaiting_confirmation",
        "awaiting_clarification",
        "completed",
        "cancelled",
    ] = "idle"
    pending_context: Optional[VoicePendingContext] = None
    executed_action: Optional[Literal["prices_updated", "order_confirmed", "cancelled"]] = None
    action_result: Optional[dict] = None


class PriceConfirmItem(BaseModel):
    product_id: Optional[int] = None
    product_name: str = Field(..., min_length=1, max_length=120)
    price: float = Field(..., gt=0)
    unit: str = Field(default="kg", min_length=1, max_length=30)
    spoken_name: Optional[str] = None


class PriceConfirmRequest(BaseModel):
    items: List[PriceConfirmItem] = Field(..., min_length=1)
    language: LanguageCode = "hi"
    broadcast_to_customers: bool = True
    confirmed_by_shopkeeper: bool = True


class BroadcastLogOut(BaseModel):
    id: int
    message: str
    language: str
    product_snapshot: str
    recipient_count: int
    recipients_summary: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PriceConfirmResponse(BaseModel):
    updated_products: List[ProductOut]
    broadcast_sent: bool
    simulated_channel: str = "Mock Customer Price List Broadcast (No external WhatsApp API)"
    broadcast_log: Optional[BroadcastLogOut] = None
    voice_reply: str


class DashboardStatsResponse(BaseModel):
    total_orders_today: int
    total_revenue_today: float
    active_products: int
    pending_orders: int
    confirmed_orders_today: int
    needs_review_orders: int
    total_customers: int
    daily_summary_text: str
    voice_summary_text: str


class ProductSalesRow(BaseModel):
    product_name: str
    unit: str
    total_quantity: float
    total_revenue: float
    order_count: int


class SalesReportResponse(BaseModel):
    total_revenue_all_time: float
    confirmed_revenue: float
    pending_revenue: float
    total_orders: int
    status_breakdown: dict
    top_products: List[ProductSalesRow]


class ShopSettingsOut(BaseModel):
    shop_name: str
    owner_name: str
    default_language: LanguageCode
    voice_replies_enabled: bool

    model_config = ConfigDict(from_attributes=True)


class ShopSettingsUpdate(BaseModel):
    shop_name: str = Field(..., min_length=1, max_length=120)
    owner_name: str = Field(..., min_length=1, max_length=120)
    default_language: LanguageCode = "hi"
    voice_replies_enabled: bool = True
