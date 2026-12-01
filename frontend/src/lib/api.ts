import type {
  BroadcastLog,
  Customer,
  CustomerPayload,
  DashboardStats,
  DemoQrPayload,
  LanguageCode,
  Order,
  OrderStatus,
  PriceConfirmResponse,
  Product,
  ProductPayload,
  SalesReport,
  VoicePendingContext,
  VoiceProcessResponse,
  VoiceProviderStatus,
  VoiceTranscribeResponse,
} from "@/types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://localhost:8000";

export class ApiError extends Error {
  status?: number;
  isNetworkError: boolean;

  constructor(
    message: string,
    options?: { status?: number; isNetworkError?: boolean }
  ) {
    super(message);
    this.name = "ApiError";
    this.status = options?.status;
    this.isNetworkError = Boolean(options?.isNetworkError);
  }
}

async function request<T>(
  path: string,
  options?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 15000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: options?.signal ?? controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options?.headers || {}),
      },
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`, {
        status: 408,
        isNetworkError: true,
      });
    }
    const reason = err instanceof Error ? err.message : "Failed to fetch";
    throw new ApiError(
      `Cannot reach backend at ${API_BASE} (${reason}).`,
      { isNetworkError: true }
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) {
        detail =
          typeof errBody.detail === "string"
            ? errBody.detail
            : JSON.stringify(errBody.detail);
      }
    } catch {
      // keep default detail
    }
    throw new ApiError(detail, { status: res.status });
  }

  return res.json() as Promise<T>;
}

export const api = {
  getBaseUrl: () => API_BASE,
  health: () => request<{ status: string; service: string }>("/health"),
  getDashboardStats: () => request<DashboardStats>("/api/dashboard/stats"),
  getSalesReport: () => request<SalesReport>("/api/reports/sales"),

  getProducts: () => request<Product[]>("/api/products"),
  createProduct: (payload: ProductPayload) =>
    request<Product>("/api/products", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateProduct: (id: number, payload: Partial<ProductPayload>) =>
    request<Product>(`/api/products/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteProduct: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/products/${id}`, {
      method: "DELETE",
    }),

  getOrders: (statusFilter?: string) => {
    const query =
      statusFilter && statusFilter !== "all"
        ? `?status_filter=${encodeURIComponent(statusFilter)}`
        : "";
    return request<Order[]>(`/api/orders${query}`);
  },
  createOrder: (payload: {
    customer_name: string;
    items: Array<{
      product_id?: number | null;
      product_name: string;
      quantity: number;
      unit?: string;
      unit_price?: number;
      needs_clarification?: boolean;
    }>;
    raw_transcript?: string;
    notes?: string;
    status?: OrderStatus;
  }) =>
    request<Order>("/api/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateOrderStatus: (id: number, status: OrderStatus, notes?: string) =>
    request<Order>(`/api/orders/${id}/status`, {
      method: "PUT",
      body: JSON.stringify({ status, notes }),
    }),
  getDemoQrPayload: (orderId: number) =>
    request<DemoQrPayload>(`/api/orders/${orderId}/demo-qr`),
  simulateDemoPayment: (orderId: number) =>
    request<Order>(`/api/orders/${orderId}/demo-payment`, {
      method: "POST",
    }),

  processVoice: (payload: {
    transcript: string;
    language: LanguageCode;
    role?: "auto" | "shopkeeper" | "customer";
    customer_name?: string;
    clarification_attempt?: number;
    audio_source?:
      | "browser_stt"
      | "simulated"
      | "text_fallback"
      | "whisper_local"
      | "whisper_stub";
    session_id?: string;
    pending_context?: VoicePendingContext | null;
  }) =>
    request<VoiceProcessResponse>("/api/voice/process", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getVoiceStatus: () => request<VoiceProviderStatus>("/api/voice/status"),

  transcribeAudio: async (
    audioBlob: Blob,
    options: {
      language: LanguageCode;
      session_id?: string;
      customer_name?: string;
      role?: "auto" | "shopkeeper" | "customer";
      pending_context?: VoicePendingContext | null;
    }
  ): Promise<VoiceTranscribeResponse> => {
    const formData = new FormData();
    formData.append("file", audioBlob, "recording.webm");
    formData.append("language", options.language);
    formData.append("process_command", "true");
    if (options.session_id) formData.append("session_id", options.session_id);
    if (options.customer_name) formData.append("customer_name", options.customer_name);
    if (options.role) formData.append("role", options.role);
    if (options.pending_context) {
      formData.append("pending_context", JSON.stringify(options.pending_context));
    }

    const timeoutMs = 28000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(`${API_BASE}/api/voice/transcribe`, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new ApiError(
          `Voice transcription request timed out after ${Math.round(timeoutMs / 1000)}s — try a shorter clip or manual transcript edit.`,
          { status: 408, isNetworkError: true }
        );
      }
      const reason = err instanceof Error ? err.message : "Failed to fetch";
      throw new ApiError(
        `Cannot reach transcription backend at ${API_BASE} (${reason}). Check that FastAPI is running on port 8000.`,
        { isNetworkError: true }
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let detail = `Audio transcription failed (${res.status})`;
      try {
        const body = await res.json();
        if (body?.detail) detail = String(body.detail);
      } catch {
        // ignore parse error
      }
      throw new ApiError(detail, { status: res.status });
    }
    return res.json() as Promise<VoiceTranscribeResponse>;
  },

  confirmPrices: (payload: {
    items: Array<{
      product_id?: number | null;
      product_name: string;
      price: number;
      unit: string;
      spoken_name?: string;
    }>;
    language: LanguageCode;
    broadcast_to_customers: boolean;
    confirmed_by_shopkeeper: boolean;
  }) =>
    request<PriceConfirmResponse>("/api/prices/confirm", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getCustomers: () => request<Customer[]>("/api/customers"),
  createCustomer: (payload: CustomerPayload) =>
    request<Customer>("/api/customers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getBroadcasts: () => request<BroadcastLog[]>("/api/broadcasts"),

  getSettings: () =>
    request<{
      shop_name: string;
      owner_name: string;
      default_language: LanguageCode;
      voice_replies_enabled: boolean;
    }>("/api/settings"),

  updateSettings: (payload: {
    shop_name: string;
    owner_name: string;
    default_language: LanguageCode;
    voice_replies_enabled: boolean;
  }) =>
    request<{
      shop_name: string;
      owner_name: string;
      default_language: LanguageCode;
      voice_replies_enabled: boolean;
    }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
