# wispr-flow — Awaaz Dukaan

**Voice-First Digital Storefront for Small Indian Businesses** (Wispr Flow × SCALER Build for Bharat Hackathon)

Awaaz Dukaan enables kirana shop owners, vegetable vendors, tailors, and neighbourhood retailers to update daily prices, accept customer orders, calculate bills, and monitor daily sales using conversational voice interactions in **Hindi**, **Kannada**, and **Tamil**—with zero paid API keys required.

---

## Problem Statement

Millions of small Indian shopkeepers manage daily price changes and neighbourhood customer orders verbally or in paper notebooks. Typing product catalogs or billing spreadsheets on mobile phones is slow and error-prone, especially for older shopkeepers (ages 35–60) operating in regional languages and code-mixed speech (Hinglish, Kanglish, Tanglish). Awaaz Dukaan makes **voice** a first-class conversational workflow with explicit safety confirmations before updating prices or creating orders.

## Key Features

- **Conversational Voice State Machine**: Supports multi-turn spoken confirmation (`"Haan"` / `"Howdu"` / `"Aama"`), cancellation (`"Nahi"` / `"Beda"` / `"Vendaam"`), and inline price/quantity corrections (`"Aloo ka rate 28 karo"`, `"Urulai vilai 28 aakkunga"`), alongside accessible UI buttons.
- **Multilingual & Code-Mixed Parsing**: Supports English, Hinglish, Hindi (Devanagari), Kannada (Kannada script & Kanglish), and Tamil (Tamil script & Tanglish) numbers, units, conjunctions, and regional product aliases across varied word orders (e.g. `"Tomato, 35 Rupees per kilo, Aloo, 25 Rupees per kilo."` and `"35 rupees kilo tomato, 25 rupees kilo potato."`).
- **Phonetic & Fuzzy Product Matching + Safety Guards**:
  - Resolves Indian-English phonetic spelling variants (e.g., `tamater` → `Tomato`, `aaloo` → `Potato`, `takkali` → `Tomato`, `pyaaz` → `Onion`) with visible confidence badges.
  - Never auto-creates new products or substitutes unrelated items from uncertain transcriptions; unresolved order items keep already-recognized items intact across clarification turns, block premature confirmation of incomplete bills (`HTTP 400` & disabled UI confirm), and support shopkeeper `needs_review` saving.
- **Native-Script TTS Replies & Sales Summary Fallback**: Generates native Devanagari, Kannada, and Tamil speech prompts (`tts_text`) and checks `window.speechSynthesis.getVoices()` before speaking—only confirming audio playback on `utterance.onstart` and falling back cleanly to on-screen regional text notices (including on Sales Reports **Speak Daily Summary**) without silently speaking English.
- **Pluggable Speech Pipeline**:
  - **Browser Speech Recognition** (`SpeechRecognition` / `webkitSpeechRecognition`) as the zero-setup default, with diagnostic error reporting.
  - **Optional Local Whisper** (`MediaRecorder` audio upload → `POST /api/voice/transcribe` → `faster-whisper` via mono 16 kHz `float32` PyAV decoding) with no API keys, lazy model loading, `task="transcribe"` code-mixed language preference, and pending clarification context hints.
  - **Demo Mode & Text Fallback**: Works even when microphone permissions are denied or unavailable.
- **Storefront & Billing Dashboard**: Configurable shop/owner branding across dashboard and bills, live KPIs, Price List CRUD (`kg`, `piece`, `litre`), automatic bill calculation preserving historical unit prices, Customers directory with simulated broadcast logs (no external WhatsApp API), Sales Reports, and Settings.

## Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Frontend (Next.js App Router + TypeScript + Tailwind CSS)               │
│  ├─ Mic Capture: Browser Web Speech API  OR  MediaRecorder (Audio Blob) │
│  ├─ Fallback: Demo Mode chips + Text Input Fallback                     │
│  ├─ TTS Output: Regional voice check via speechSynthesis.getVoices()    │
│  └─ Views: Dashboard, Price List, Orders (+BillModal), Customers,       │
│            Sales Reports, Settings                                      │
└───────────────────────────┬──────────────────────────┬──────────────────┘
                            │ JSON (transcript +       │ multipart/form-data
                            │ pending_context)         │ (audio clip)
                            ▼                          ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Backend (FastAPI + SQLAlchemy + SQLite)                                 │
│  ├─ POST /api/voice/transcribe ─► WhisperSpeechAdapter (faster-whisper) │
│  ├─ POST /api/voice/process    ─► VoiceCommandParser + State Machine    │
│  ├─ POST /api/prices/confirm   ─► SQLite Product Update + BroadcastLog  │
│  ├─ /api/products, /api/orders, /api/customers, /api/dashboard/stats,   │
│  │  /api/reports/sales, /api/settings, /api/voice/status, /health       │
│  └─ Persistent SQLite DB (backend/data/awaaz_dukaan.db)                 │
└─────────────────────────────────────────────────────────────────────────┘
```

### Project Directory Structure

```text
awaaz-dukaan/
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI app, CORS, startup seeding, /health
│   │   ├── database/                # SQLAlchemy engine & SQLite session setup
│   │   ├── models/                  # Product, Customer, Order, OrderItem, BroadcastLog, ShopSettings
│   │   ├── schemas/                 # Pydantic v2 contracts
│   │   ├── routes/                  # products, orders, voice, dashboard endpoints
│   │   └── services/                # speech_service, transaction_service, seed_service, stats_service
│   ├── scripts/
│   │   └── reset_demo_db.py         # Safe demo DB seed/reset script with .bak backup
│   ├── tests/
│   │   └── test_api.py              # Pytest integration suite
│   ├── Dockerfile
│   ├── pytest.ini
│   ├── requirements.txt             # Core dependencies (no heavy ML models)
│   └── requirements-whisper.txt     # Optional local faster-whisper dependency
├── frontend/
│   ├── src/
│   │   ├── app/                     # Next.js App Router pages & layout
│   │   ├── components/              # Sidebar, OverviewCards, VoiceAssistant, BillModal, Views
│   │   ├── lib/                     # Typed API client & Web Speech helpers
│   │   └── types/                   # TypeScript interfaces
│   ├── Dockerfile
│   └── package.json
├── docker-compose.yml
├── .gitignore
└── README.md
```

## Dependencies

- **Backend Core** (`backend/requirements.txt`): `fastapi`, `uvicorn[standard]`, `sqlalchemy`, `pydantic`, `python-multipart`, `httpx`, `pytest`
- **Backend Optional Local STT** (`backend/requirements-whisper.txt`): `faster-whisper` (zero API keys required; installs `ctranslate2`, `onnxruntime`, `av`, `huggingface-hub`)
- **Frontend** (`frontend/package.json`): `next` (App Router), `react`, `react-dom`, `typescript`, `tailwindcss`, `lucide-react`

---

## Setup & Local Development

### Prerequisites
- Standalone Python 3.12+ (on Windows, use `python.org` Python 3.12 rather than Anaconda Python if enabling `faster-whisper` so `ctranslate2` loads the system `MSVCP140.dll`)
- Node.js 20+ & npm
- (Optional) Docker & Docker Compose
- (Optional) `faster-whisper` if using local server-side audio transcription

### 1. Start the Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```
- API root: `http://localhost:8000`
- Interactive Swagger docs: `http://localhost:8000/docs`
- Health check: `http://localhost:8000/health`

### 2. Start the Frontend
```bash
cd frontend
npm install
npm run dev
```
- Frontend URL: `http://localhost:3000`

### 3. Run Automated Tests & Production Build
```bash
# Backend tests
cd backend
python -m pytest -v

# Frontend production build
cd ../frontend
npm run build
```

---

## Optional Local `faster-whisper` Setup (Zero API Keys)

By default, Awaaz Dukaan uses **Browser Speech Recognition** (`SpeechRecognition`) and **does not** install or download large speech models at startup. To enable local server-side audio transcription (`MediaRecorder` → `POST /api/voice/transcribe`):

1. Install the optional package in your backend virtual environment:
   ```bash
   cd backend
   pip install -r requirements-whisper.txt
   ```
2. Configure environment variables before starting `uvicorn` (optional):
   - `SPEECH_PROVIDER=whisper` (or `auto` to allow switching in the UI)
   - `WHISPER_MODEL_SIZE=small` (`tiny`, `base`, `small`, or `medium`)
   - `WHISPER_DEVICE=cpu` (`cpu` or `cuda`)
   - `WHISPER_COMPUTE_TYPE=int8`
3. In the dashboard Voice Assistant, switch **Speech Engine** to **Local Whisper**, tap the mic to record an audio clip, and tap again to stop & transcribe.
   - Note: The first transcription request downloads the chosen Whisper model weights to your local Hugging Face cache. If `faster-whisper` is not installed, `POST /api/voice/transcribe` returns `HTTP 503` and the UI falls back to Browser Speech / Demo Mode.

---

## Manual Live Microphone Testing (Windows Chrome)

Headless test runners cannot capture physical microphone audio, so live speech should be verified directly on Windows Chrome:

1. Open **Google Chrome** on Windows and navigate to `http://localhost:3000`.
2. Verify the **Backend Status** pill shows `API Connected` and open **Settings** to check which regional browser TTS voices (`Hindi`, `Kannada`, `Tamil`) are installed on your Windows OS.
3. On **Dashboard**, select **Hindi (`हिन्दी`)** and ensure **Speech Engine** is set to **Browser Speech**.
4. Click **Tap Mic to Speak**. When Chrome prompts *"localhost:3000 wants to use your microphone"*, click **Allow**.
   - *(If previously blocked, click the tune/lock icon to the left of the URL bar → Microphone → Allow → reload page.)*
5. Speak clearly: `"Aaj tamatar 30 rupees kilo, aloo 25"`.
   - Confirm the **Transcription Preview** updates and the **AI Interpretation** card shows `Tomato ₹30/kg` and `Potato ₹25/kg` with `"Voice Confirmation Active"`.
6. Click **Reply by Voice** (or tap the mic) and say `"Aloo ka rate 28 karo"`, then tap again and say `"Haan"` to confirm without clicking any button.
7. Repeat with **Kannada** (`"Ivattu tomato 30 rupayi kg"` → `"Beda"`) and **Tamil** (`"2 kilo thakkali anuppunga, 1 kilo urulaikizhangu"` → `"Aama"`).

---

## Safe Demo Database Seed & Reset

Awaaz Dukaan auto-seeds an empty SQLite database on first startup. To safely inspect or reset the demo database without risking accidental data loss, use [`backend/scripts/reset_demo_db.py`](backend/scripts/reset_demo_db.py):

```bash
cd backend

# Safe check: refuses to overwrite if records already exist
python scripts/reset_demo_db.py

# Explicit reset: creates a timestamped .bak backup first and prompts for "RESET"
python scripts/reset_demo_db.py --confirm-reset

# Non-interactive explicit reset (still creates .bak backup)
python scripts/reset_demo_db.py --confirm-reset --yes
```

---

## Docker Setup

From the repository root:
```bash
docker compose up --build
```
- Frontend: `http://localhost:3000`
- Backend: `http://localhost:8000` (with `/health` check)
- Persistent SQLite database stored in the `awaaz_sqlite_data` Docker volume.

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Service liveness check |
| `GET` | `/api/voice/status` | Speech provider configuration & `faster-whisper` readiness |
| `POST` | `/api/voice/transcribe` | Optional local audio transcription (`faster-whisper`) + NLU parse |
| `POST` | `/api/voice/process` | Parse voice/text transcript with conversational state machine |
| `POST` | `/api/prices/confirm` | Persist confirmed prices & log simulated customer broadcast |
| `GET` | `/api/products` | List catalog products |
| `POST` | `/api/products` | Create a product |
| `PUT` | `/api/products/{id}` | Update product price/unit/aliases |
| `DELETE` | `/api/products/{id}` | Delete a product |
| `GET` | `/api/orders` | List orders (optional `status_filter`) |
| `POST` | `/api/orders` | Create order with automatic bill calculation & price snapshot |
| `PUT` | `/api/orders/{id}/status` | Confirm, reject, or flag order |
| `GET` | `/api/dashboard/stats` | Live KPI metrics & daily summary |
| `GET` | `/api/customers` | List saved customers |
| `POST` | `/api/customers` | Add a customer |
| `GET` | `/api/broadcasts` | List simulated customer price broadcasts |
| `GET` | `/api/reports/sales` | Product-wise & status sales breakdown |
| `GET` / `PUT` | `/api/settings` | Read or update shop branding & voice preferences |

---

## Demo Workflow (No Mic Required)

1. **Price Update**: Click Demo Mode *"Hindi: Tamatar 30, Aloo 25"*.
2. **Voice Correction & Confirmation**: Click the voice reply chip `'Say "Aloo 28 karo"'`, then click `'Say "Haan, bhej do"'` (or use the UI Confirm/Edit/Cancel buttons).
3. **Simulated Customer Broadcast**: Review the mock customer communication banner (`Simulated Customer Price List Broadcast`).
4. **Customer Order & Bill**: Click *"Hindi: 2 kg Tamatar, 1 kg Aloo"*, confirm via voice reply or button, and inspect the generated itemized bill.
5. **Phonetic & Unknown Safety**: Test *"Phonetic: Tamater 32, Aaloo 26"* (displays fuzzy/phonetic badges) and *"Unknown: 2 kg dragonfruit"* (requests clarification without inventing a price).
6. **Daily Summary**: Click *"Hindi: Aaj kitne orders aaye?"* to view live SQLite-backed totals.

---

## Current Limitations

- **Live Acoustic Microphone Testing**: Headless browser verification tested the `MediaRecorder` → `/api/voice/transcribe` → `faster-whisper` pipeline using synthesized spoken WAV streams (`--use-file-for-fake-audio-capture`), while physical microphone speech with natural accents and Browser Web Speech API (`SpeechRecognition`) require manual testing on a machine with microphone hardware.
- **Optional `faster-whisper` Model Size**: Not installed by default in `requirements.txt` to avoid downloading ~150MB–500MB weights at startup; CPU transcription latency depends on host hardware, and Indian accents on rare/out-of-vocabulary words can still require clarification.
- **OS Regional TTS Voices**: Browser `SpeechSynthesis` only speaks Hindi (`hi-IN`), Kannada (`kn-IN`), or Tamil (`ta-IN`) if matching language voice packs are installed on the user's OS/browser; otherwise the UI suppresses English fallback and displays native-script text with an explicit audio-unavailable notice.
- **Deterministic NLU Scope**: Parses structured grocery/kirana price, order, and summary patterns rather than open-ended LLM conversation.
- **Simulated Customer Messaging**: Price-list sharing is logged locally in SQLite (`BroadcastLog`) and does not connect to WhatsApp Business API.
- **Single-Store MVP**: No multi-tenant login or authentication layer.
