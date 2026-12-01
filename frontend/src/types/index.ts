export type LanguageCode = "hi" | "kn" | "ta" | "en";

export type NavSection =
  | "dashboard"
  | "prices"
  | "orders"
  | "customers"
  | "reports"
  | "settings";

export type OrderStatus = "pending" | "confirmed" | "rejected" | "needs_review";
export type DemoPaymentStatus = "unpaid" | "demo_paid";

export interface Product {
  id: number;
  name: string;
  local_names: string;
  price: number;
  unit: string;
  category: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductPayload {
  name: string;
  local_names: string;
  price: number;
  unit: string;
  category: string;
  is_active?: boolean;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  preferred_language: string;
  notes: string;
  order_count: number;
  total_spent: number;
  created_at: string;
}

export interface CustomerPayload {
  name: string;
  phone: string;
  preferred_language: string;
  notes: string;
}

export interface OrderItem {
  id: number;
  product_id: number | null;
  product_name: string;
  quantity: number;
  unit: string;
  unit_price: number;
  subtotal: number;
  needs_clarification: boolean;
}

export interface Order {
  id: number;
  customer_id: number | null;
  customer_name: string;
  status: OrderStatus;
  total_amount: number;
  raw_transcript: string;
  notes: string;
  payment_status?: DemoPaymentStatus;
  payment_method?: string;
  payment_reference?: string;
  payment_upi_id?: string;
  paid_amount?: number | null;
  paid_at?: string | null;
  items: OrderItem[];
  created_at: string;
  updated_at: string;
}

export interface DemoQrPayload {
  order_id: number;
  order_status: string;
  shop_name: string;
  amount: number;
  upi_id: string;
  payment_label: string;
  instruction: string;
  disclaimer: string;
  is_demo: boolean;
  is_real_upi_uri: boolean;
  qr_payload: string;
}

export interface ExtractedPriceItem {
  product_id: number | null;
  product_name: string;
  spoken_name: string;
  price: number;
  unit: string;
  previous_price: number | null;
  is_new_product: boolean;
  confidence?: number;
  match_type?: "exact" | "phonetic" | "fuzzy" | "new_product";
}

export interface ExtractedOrderItem {
  product_id: number | null;
  product_name: string;
  spoken_name: string;
  quantity: number;
  unit: string;
  unit_price: number;
  subtotal: number;
  is_available: boolean;
  confidence?: number;
  match_type?: "exact" | "phonetic" | "fuzzy";
}

export interface AmbiguousItem {
  spoken_text: string;
  reason: string;
  suggested_product?: string | null;
  suggested_product_id?: number | null;
  suggested_price?: number | null;
  suggested_quantity?: number | null;
  suggested_unit?: string | null;
  confidence?: number;
  missing_field:
    | "price"
    | "quantity"
    | "product"
    | "unknown_item"
    | "new_product_approval";
}

export interface VoicePendingContext {
  action_type:
    | "price_update"
    | "place_order"
    | "approve_new_product"
    | "clarify_uncertain_item";
  extracted_prices: ExtractedPriceItem[];
  extracted_orders: ExtractedOrderItem[];
  ambiguous_items: AmbiguousItem[];
  customer_name: string;
  raw_transcript: string;
}

export interface VoiceProcessResponse {
  intent:
    | "price_update"
    | "place_order"
    | "daily_summary"
    | "voice_confirmed"
    | "voice_cancelled"
    | "unknown";
  language: string;
  transcript: string;
  normalized_transcript: string;
  speech_engine: string;
  transcription_confidence?: number | null;
  low_transcription_confidence?: boolean;
  extracted_prices: ExtractedPriceItem[];
  extracted_orders: ExtractedOrderItem[];
  ambiguous_items: AmbiguousItem[];
  calculated_total: number;
  confirmation_prompt: string;
  voice_reply: string;
  tts_text?: string;
  requires_confirmation: boolean;
  needs_clarification: boolean;
  mark_for_review: boolean;
  customer_name: string;
  summary_stats?: DashboardStats | null;
  conversation_state?:
    | "idle"
    | "awaiting_confirmation"
    | "awaiting_clarification"
    | "completed"
    | "cancelled";
  pending_context?: VoicePendingContext | null;
  executed_action?: "prices_updated" | "order_confirmed" | "cancelled" | null;
  action_result?: Record<string, unknown> | null;
}

export interface VoiceProviderStatus {
  configured_provider: string;
  whisper_installed: boolean;
  whisper_model_size: string;
  supported_languages: string[];
  fallback_engine: string;
  requires_api_key: boolean;
}

export interface VoiceTranscribeResponse {
  transcript: string;
  language: string;
  engine: string;
  transcription_confidence?: number | null;
  low_confidence?: boolean;
  detected_language?: string | null;
  parsed_response: VoiceProcessResponse | null;
}

export interface BroadcastLog {
  id: number;
  message: string;
  language: string;
  product_snapshot: string;
  recipient_count: number;
  recipients_summary: string;
  created_at: string;
}

export interface PriceConfirmResponse {
  updated_products: Product[];
  broadcast_sent: boolean;
  simulated_channel: string;
  broadcast_log: BroadcastLog | null;
  voice_reply: string;
}

export interface DashboardStats {
  total_orders_today: number;
  total_revenue_today: number;
  active_products: number;
  pending_orders: number;
  confirmed_orders_today: number;
  needs_review_orders: number;
  total_customers: number;
  daily_summary_text: string;
  voice_summary_text: string;
}

export interface ProductSalesRow {
  product_name: string;
  unit: string;
  total_quantity: number;
  total_revenue: number;
  order_count: number;
}

export interface SalesReport {
  total_revenue_all_time: number;
  confirmed_revenue: number;
  pending_revenue: number;
  total_orders: number;
  status_breakdown: Record<string, number>;
  top_products: ProductSalesRow[];
}

export interface ShopSettings {
  shopName: string;
  ownerName: string;
  defaultLanguage: LanguageCode;
  voiceRepliesEnabled: boolean;
}
