"""Integration tests for Awaaz Dukaan FastAPI backend."""

import os
from pathlib import Path
import tempfile

import pytest
from fastapi.testclient import TestClient

# Use an isolated temp SQLite database for tests
TEST_DB_DIR = tempfile.mkdtemp()
TEST_DB_PATH = Path(TEST_DB_DIR) / "test_awaaz_dukaan.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_health_endpoint(client: TestClient):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"


def test_seeded_products_and_dashboard_stats(client: TestClient):
    products_res = client.get("/api/products")
    assert products_res.status_code == 200
    products = products_res.json()
    assert len(products) >= 8

    stats_res = client.get("/api/dashboard/stats")
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["total_orders_today"] == 2
    assert stats["total_revenue_today"] == 325.0


def test_product_crud(client: TestClient):
    create_res = client.post(
        "/api/products",
        json={
            "name": "Spinach",
            "local_names": "palak,spinach,keerai",
            "price": 20.0,
            "unit": "piece",
            "category": "Vegetables",
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["name"] == "Spinach"
    prod_id = created["id"]

    update_res = client.put(f"/api/products/{prod_id}", json={"price": 22.0})
    assert update_res.status_code == 200
    assert update_res.json()["price"] == 22.0

    del_res = client.delete(f"/api/products/{prod_id}")
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True


def test_step1_to_step6_hackathon_demo_workflow(client: TestClient):
    # STEP 1: Shopkeeper speaks price update
    voice_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aaj tamatar 30 rupees kilo, aloo 25.",
            "language": "hi",
            "role": "auto",
            "audio_source": "simulated",
        },
    )
    assert voice_res.status_code == 200
    voice_data = voice_res.json()
    assert voice_data["intent"] == "price_update"
    assert voice_data["requires_confirmation"] is True
    assert len(voice_data["extracted_prices"]) == 2
    prices_by_name = {p["product_name"]: p for p in voice_data["extracted_prices"]}
    assert prices_by_name["Tomato"]["price"] == 30.0
    assert prices_by_name["Potato"]["price"] == 25.0
    assert "Customers ko bheju?" in voice_data["confirmation_prompt"]

    # Confirm price cannot publish without explicit confirmation
    unconfirmed_res = client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {"product_name": "Tomato", "price": 30, "unit": "kg"},
                {"product_name": "Potato", "price": 25, "unit": "kg"},
            ],
            "language": "hi",
            "broadcast_to_customers": True,
            "confirmed_by_shopkeeper": False,
        },
    )
    assert unconfirmed_res.status_code == 400

    # STEP 2 & 3: Shopkeeper confirms prices -> DB updated + mock broadcast logged
    confirm_res = client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {"product_name": "Tomato", "price": 30, "unit": "kg"},
                {"product_name": "Potato", "price": 25, "unit": "kg"},
            ],
            "language": "hi",
            "broadcast_to_customers": True,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert confirm_res.status_code == 200
    confirm_data = confirm_res.json()
    assert confirm_data["broadcast_sent"] is True
    assert confirm_data["broadcast_log"]["recipient_count"] >= 4

    # STEP 4: Customer places order
    order_voice = client.post(
        "/api/voice/process",
        json={
            "transcript": "2 kilo tamatar bhejo, 1 kilo aloo.",
            "language": "hi",
            "role": "auto",
            "customer_name": "Anita Sharma",
            "audio_source": "simulated",
        },
    )
    assert order_voice.status_code == 200
    ov_data = order_voice.json()
    assert ov_data["intent"] == "place_order"
    assert ov_data["calculated_total"] == 85.0
    assert len(ov_data["extracted_orders"]) == 2

    # STEP 5: Persist order and verify bill calculation
    order_create = client.post(
        "/api/orders",
        json={
            "customer_name": "Anita Sharma",
            "raw_transcript": "2 kilo tamatar bhejo, 1 kilo aloo.",
            "items": [
                {"product_name": "Tomato", "quantity": 2, "unit": "kg"},
                {"product_name": "Potato", "quantity": 1, "unit": "kg"},
            ],
        },
    )
    assert order_create.status_code == 201
    created_order = order_create.json()
    assert created_order["total_amount"] == 85.0
    assert created_order["status"] == "pending"

    confirm_order_res = client.put(
        f"/api/orders/{created_order['id']}/status",
        json={"status": "confirmed"},
    )
    assert confirm_order_res.status_code == 200
    assert confirm_order_res.json()["status"] == "confirmed"

    # STEP 6: Verify daily summary reflects 3 orders and ₹410 total
    stats_res = client.get("/api/dashboard/stats")
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["total_orders_today"] == 3
    assert stats["total_revenue_today"] == 410.0
    assert stats["daily_summary_text"] == "3 new orders, 410 rupees total."


def test_multilingual_kannada_tamil_and_clarification(client: TestClient):
    kn_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Ivattu tomato 35 rupayi kg, aalu 28.",
            "language": "kn",
        },
    )
    assert kn_res.status_code == 200
    assert kn_res.json()["intent"] == "price_update"
    assert "kalisala?" in kn_res.json()["confirmation_prompt"]

    ta_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "2 kilo thakkali anuppunga, 1 kilo urulaikizhangu.",
            "language": "ta",
        },
    )
    assert ta_res.status_code == 200
    assert ta_res.json()["intent"] == "place_order"
    assert len(ta_res.json()["extracted_orders"]) == 2

    # Unclear quantity -> must ask clarification and not guess
    unclear_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Tamatar bhejo",
            "language": "hi",
            "clarification_attempt": 0,
        },
    )
    assert unclear_res.status_code == 200
    assert unclear_res.json()["needs_clarification"] is True
    assert unclear_res.json()["mark_for_review"] is False
    assert len(unclear_res.json()["extracted_orders"]) == 0

    # Second unresolved attempt -> mark for shopkeeper review
    review_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "2 kilo dragonfruit bhejo",
            "language": "hi",
            "clarification_attempt": 1,
        },
    )
    assert review_res.status_code == 200
    assert review_res.json()["needs_clarification"] is True
    assert review_res.json()["mark_for_review"] is True


def test_configurable_shop_settings(client: TestClient):
    initial = client.get("/api/settings")
    assert initial.status_code == 200
    assert initial.json()["shop_name"] == "Awaaz Dukaan"
    assert initial.json()["owner_name"] == "Store Owner"

    updated = client.put(
        "/api/settings",
        json={
            "shop_name": "Kaveri Fresh Mart",
            "owner_name": "Raghavendra Rao",
            "default_language": "kn",
            "voice_replies_enabled": False,
        },
    )
    assert updated.status_code == 200
    data = updated.json()
    assert data["shop_name"] == "Kaveri Fresh Mart"
    assert data["owner_name"] == "Raghavendra Rao"
    assert data["default_language"] == "kn"
    assert data["voice_replies_enabled"] is False

    fetched = client.get("/api/settings")
    assert fetched.status_code == 200
    assert fetched.json()["shop_name"] == "Kaveri Fresh Mart"


def test_historical_order_prices_preserved_after_price_update(client: TestClient):
    # Create an order at current Tomato price (30) and Potato price (25)
    order_res = client.post(
        "/api/orders",
        json={
            "customer_name": "Ramesh Gupta",
            "items": [
                {"product_name": "Tomato", "quantity": 2, "unit": "kg"},
                {"product_name": "Potato", "quantity": 1, "unit": "kg"},
            ],
        },
    )
    assert order_res.status_code == 201
    created_order = order_res.json()
    order_id = created_order["id"]
    assert created_order["total_amount"] == 85.0

    # Update Tomato price to 60 and Potato price to 40
    confirm_res = client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {"product_name": "Tomato", "price": 60, "unit": "kg"},
                {"product_name": "Potato", "price": 40, "unit": "kg"},
            ],
            "language": "hi",
            "broadcast_to_customers": False,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert confirm_res.status_code == 200

    # Fetch historical order and verify unit prices and total remain locked at 30/25 -> 85.0
    orders_res = client.get("/api/orders")
    assert orders_res.status_code == 200
    historical = next(o for o in orders_res.json() if o["id"] == order_id)
    assert historical["total_amount"] == 85.0
    items_by_name = {i["product_name"]: i for i in historical["items"]}
    assert items_by_name["Tomato"]["unit_price"] == 30.0
    assert items_by_name["Tomato"]["subtotal"] == 60.0
    assert items_by_name["Potato"]["unit_price"] == 25.0
    assert items_by_name["Potato"]["subtotal"] == 25.0


def test_phase1_phonetic_fuzzy_and_unknown_product_safety(client: TestClient):
    # Phonetic / regional variations should match cleanly
    phonetic_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aaj tamater 32 rupees kilo, aaloo 26, takkali 32.",
            "language": "hi",
        },
    )
    assert phonetic_res.status_code == 200
    p_data = phonetic_res.json()
    assert p_data["intent"] == "price_update"
    names = {item["product_name"] for item in p_data["extracted_prices"]}
    assert "Tomato" in names
    assert "Potato" in names

    # Verify match_type reflects phonetic/fuzzy (not exact) for Tamater & Aaloo
    assert p_data["extracted_prices"][0]["product_name"] == "Tomato"
    assert p_data["extracted_prices"][0]["match_type"] in ("phonetic", "fuzzy")
    assert p_data["extracted_prices"][1]["product_name"] == "Potato"
    assert p_data["extracted_prices"][1]["match_type"] in ("phonetic", "fuzzy")

    # Uncertain transcription ("samatar 30") must NOT auto-create a "Samatar" product
    uncertain_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aaj samatar 30 rupees kilo.",
            "language": "hi",
        },
    )
    assert uncertain_res.status_code == 200
    u_data = uncertain_res.json()
    assert u_data["needs_clarification"] is True
    assert len(u_data["extracted_prices"]) == 0
    assert u_data["ambiguous_items"][0]["suggested_product"] == "Tomato"

    # Brand new unknown item ("avocado 150") must ask explicit approval, never auto-publish
    new_prod_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aaj avocado 150 rupees kilo.",
            "language": "hi",
        },
    )
    assert new_prod_res.status_code == 200
    np_data = new_prod_res.json()
    assert np_data["needs_clarification"] is True
    assert len(np_data["extracted_prices"]) == 0
    assert np_data["ambiguous_items"][0]["missing_field"] == "new_product_approval"
    assert np_data["ambiguous_items"][0]["suggested_product"] == "Avocado"


def test_phase2_voice_confirmation_cancellation_and_correction(client: TestClient):
    session_id = "test-session-phase2"

    # 1. Start price update -> pending_context returned, DB NOT changed yet
    step1 = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aaj tamatar 33 rupees kilo, aloo 27.",
            "language": "hi",
            "session_id": session_id,
        },
    )
    assert step1.status_code == 200
    s1 = step1.json()
    assert s1["conversation_state"] == "awaiting_confirmation"
    assert s1["pending_context"]["action_type"] == "price_update"

    # 2. Voice inline correction: "Aloo ka rate 28 karo."
    step2 = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aloo ka rate 28 karo.",
            "language": "hi",
            "session_id": session_id,
        },
    )
    assert step2.status_code == 200
    s2 = step2.json()
    assert s2["conversation_state"] == "awaiting_confirmation"
    prices = {p["product_name"]: p["price"] for p in s2["extracted_prices"]}
    assert prices["Tomato"] == 33.0
    assert prices["Potato"] == 28.0

    # 3. Voice confirmation: "Haan" -> executes DB update without button click
    step3 = client.post(
        "/api/voice/process",
        json={
            "transcript": "Haan",
            "language": "hi",
            "session_id": session_id,
        },
    )
    assert step3.status_code == 200
    s3 = step3.json()
    assert s3["intent"] == "voice_confirmed"
    assert s3["executed_action"] == "prices_updated"
    assert s3["conversation_state"] == "completed"

    prods = {p["name"]: p["price"] for p in client.get("/api/products").json()}
    assert prods["Tomato"] == 33.0
    assert prods["Potato"] == 28.0

    # 4. Voice cancellation in Kannada ("Beda") must NOT change DB
    kn_start = client.post(
        "/api/voice/process",
        json={
            "transcript": "Ivattu tomato 99 rupayi kg.",
            "language": "kn",
            "pending_context": None,
        },
    ).json()
    assert kn_start["conversation_state"] == "awaiting_confirmation"

    kn_cancel = client.post(
        "/api/voice/process",
        json={
            "transcript": "Beda",
            "language": "kn",
            "pending_context": kn_start["pending_context"],
        },
    )
    assert kn_cancel.status_code == 200
    assert kn_cancel.json()["intent"] == "voice_cancelled"
    assert kn_cancel.json()["executed_action"] == "cancelled"

    prods_after_cancel = {p["name"]: p["price"] for p in client.get("/api/products").json()}
    assert prods_after_cancel["Tomato"] == 33.0

    # 5. Voice order + voice confirmation ("Aama") in Tamil
    ta_order = client.post(
        "/api/voice/process",
        json={
            "transcript": "2 kilo thakkali anuppunga, 1 kilo urulaikizhangu.",
            "language": "ta",
            "customer_name": "Karthik Sundaram",
        },
    ).json()
    assert ta_order["calculated_total"] == 94.0  # 2*33 + 1*28

    ta_confirm = client.post(
        "/api/voice/process",
        json={
            "transcript": "Aama",
            "language": "ta",
            "pending_context": ta_order["pending_context"],
        },
    )
    assert ta_confirm.status_code == 200
    tc = ta_confirm.json()
    assert tc["executed_action"] == "order_confirmed"
    assert tc["action_result"]["total_amount"] == 94.0


def test_phase3_and_phase4_native_scripts_and_tts(client: TestClient):
    # Devanagari Hindi numbers, conjunctions, and native script TTS reply
    hi_native = client.post(
        "/api/voice/process",
        json={
            "transcript": "दो किलो टमाटर और एक किलो आलू भेजो",
            "language": "hi",
        },
    )
    assert hi_native.status_code == 200
    h_data = hi_native.json()
    assert h_data["intent"] == "place_order"
    assert len(h_data["extracted_orders"]) == 2
    assert h_data["extracted_orders"][0]["quantity"] == 2.0
    assert h_data["extracted_orders"][1]["quantity"] == 1.0
    assert any("\u0900" <= ch <= "\u097f" for ch in h_data["tts_text"])

    # Kannada script price update + native script TTS
    kn_native = client.post(
        "/api/voice/process",
        json={
            "transcript": "ಇವತ್ತು ಟೊಮೇಟೊ ೩೦ ರೂಪಾಯಿ ಕೆಜಿ ಮತ್ತು ಆಲೂಗಡ್ಡೆ ೨೫",
            "language": "kn",
        },
    )
    assert kn_native.status_code == 200
    k_data = kn_native.json()
    assert k_data["intent"] == "price_update"
    assert len(k_data["extracted_prices"]) == 2
    assert any("\u0c80" <= ch <= "\u0cff" for ch in k_data["tts_text"])

    # Tamil script order + native script TTS
    ta_native = client.post(
        "/api/voice/process",
        json={
            "transcript": "இரண்டு கிலோ தக்காளி மற்றும் ஒரு கிலோ உருளைக்கிழங்கு அனுப்புங்க",
            "language": "ta",
        },
    )
    assert ta_native.status_code == 200
    t_data = ta_native.json()
    assert t_data["intent"] == "place_order"
    assert len(t_data["extracted_orders"]) == 2
    assert any("\u0b80" <= ch <= "\u0bff" for ch in t_data["tts_text"])


def test_phase5_audio_transcribe_endpoint_and_provider_status(
    client: TestClient, monkeypatch
):
    status_res = client.get("/api/voice/status")
    assert status_res.status_code == 200
    status_data = status_res.json()
    assert status_data["requires_api_key"] is False
    assert set(status_data["supported_languages"]) == {"hi", "kn", "ta", "en"}

    # Empty upload rejected cleanly
    empty_res = client.post(
        "/api/voice/transcribe",
        data={"language": "hi"},
        files={"file": ("empty.webm", b"", "audio/webm")},
    )
    assert empty_res.status_code == 400

    # When faster-whisper is unavailable, returns 503 with clear fallback message
    from app.services.speech_service import WhisperSpeechAdapter, WhisperUnavailableError

    def raise_unavailable(*args, **kwargs):
        raise WhisperUnavailableError("faster-whisper not installed in test")

    monkeypatch.setattr(
        WhisperSpeechAdapter, "transcribe_audio_bytes", raise_unavailable
    )
    unavail_res = client.post(
        "/api/voice/transcribe",
        data={"language": "hi"},
        files={"file": ("clip.webm", b"RIFF0000", "audio/webm")},
    )
    assert unavail_res.status_code == 503

    # When WhisperSpeechAdapter returns a transcript, /api/voice/transcribe parses it end-to-end
    def mock_transcribe(self, audio_bytes, language, filename=None, initial_prompt=None):
        return "2 kilo tamatar bhejo, 1 kilo aloo"

    monkeypatch.setattr(
        WhisperSpeechAdapter, "transcribe_audio_bytes", mock_transcribe
    )
    ok_res = client.post(
        "/api/voice/transcribe",
        data={"language": "hi", "process_command": "true", "customer_name": "Ramesh Gupta"},
        files={"file": ("order.webm", b"FAKEWEBM", "audio/webm")},
    )
    assert ok_res.status_code == 200
    ok_data = ok_res.json()
    assert ok_data["transcript"] == "2 kilo tamatar bhejo, 1 kilo aloo"
    assert ok_data["parsed_response"]["intent"] == "place_order"
    assert ok_data["parsed_response"]["customer_name"] == "Ramesh Gupta"
    assert len(ok_data["parsed_response"]["extracted_orders"]) == 2

    # Invalid / undecodable audio raises AudioDecodeError -> HTTP 400 with CORS headers preserved
    from app.services.speech_service import AudioDecodeError

    def raise_decode_error(*args, **kwargs):
        raise AudioDecodeError("Corrupt audio stream")

    monkeypatch.setattr(
        WhisperSpeechAdapter, "transcribe_audio_bytes", raise_decode_error
    )
    bad_res = client.post(
        "/api/voice/transcribe",
        headers={"Origin": "http://localhost:3000"},
        data={"language": "hi"},
        files={"file": ("bad.webm", b"NOTAUDIO", "audio/webm")},
    )
    assert bad_res.status_code == 400
    assert bad_res.headers.get("access-control-allow-origin") in (
        "*",
        "http://localhost:3000",
    )


def test_fresh_order_command_not_hijacked_by_pending_price_session(client: TestClient):
    sid = "session-no-hijack"
    first = client.post(
        "/api/voice/process",
        json={
            "transcript": "Ivattu tomato 30 rupayi kg, aalu 25.",
            "language": "kn",
            "role": "shopkeeper",
            "session_id": sid,
        },
    )
    assert first.status_code == 200
    assert first.json()["intent"] == "price_update"

    # Fresh Tamil order in same session with role="customer" (or order verb) must parse as place_order
    second = client.post(
        "/api/voice/process",
        json={
            "transcript": "2 kilo thakkali anuppunga, 1 kilo urulaikizhangu.",
            "language": "ta",
            "role": "customer",
            "session_id": sid,
        },
    )
    assert second.status_code == 200
    s_data = second.json()
    assert s_data["intent"] == "place_order"
    assert len(s_data["extracted_orders"]) == 2
    assert s_data["extracted_orders"][0]["quantity"] == 2.0


def test_safe_demo_seed_reset_guard(client: TestClient):
    from scripts.reset_demo_db import safe_reset_demo_db

    # Without explicit confirm_reset=True, must abort and preserve existing records
    aborted = safe_reset_demo_db(confirm_reset=False, non_interactive=True)
    assert aborted["status"] == "aborted_existing_data"
    assert aborted["products"] > 0
    assert aborted["orders"] > 0

    # With explicit approval, creates a .bak backup and resets cleanly to 8 products & 2 orders
    reset_res = safe_reset_demo_db(confirm_reset=True, non_interactive=True)
    assert reset_res["status"] == "reset_completed"
    assert reset_res["products"] == 8
    assert reset_res["orders"] == 2
    assert reset_res["backup_path"] is not None
    assert Path(reset_res["backup_path"]).exists()


def test_multilingual_word_orders_and_english_in_hindi_mode(client: TestClient):
    before_products = {p["name"]: p["price"] for p in client.get("/api/products").json()}

    # 1. Comma between item and price ("Tomato, 35 Rupees per kilo, Aloo, 25 Rupees per kilo.") in Hindi mode
    comma_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Tomato, 35 Rupees per kilo, Aloo, 25 Rupees per kilo.",
            "language": "hi",
            "audio_source": "whisper_local",
        },
    )
    assert comma_res.status_code == 200
    comma_data = comma_res.json()
    assert comma_data["intent"] == "price_update"
    assert comma_data["requires_confirmation"] is True
    assert comma_data["ambiguous_items"] == []
    by_name = {p["product_name"]: p for p in comma_data["extracted_prices"]}
    assert by_name["Tomato"]["price"] == 35.0
    assert by_name["Tomato"]["unit"] == "kg"
    assert by_name["Potato"]["price"] == 25.0
    assert by_name["Potato"]["unit"] == "kg"

    # Prices must NOT be updated silently before confirmation
    still_unchanged = {p["name"]: p["price"] for p in client.get("/api/products").json()}
    assert still_unchanged["Tomato"] == before_products["Tomato"]
    assert still_unchanged["Potato"] == before_products["Potato"]

    # 2. English input accepted across Hindi, Kannada, and Tamil UI language preferences
    for lang in ("hi", "kn", "ta"):
        en_res = client.post(
            "/api/voice/process",
            json={
                "transcript": "Tomato 35 rupees per kilo, potato 25 rupees per kilo.",
                "language": lang,
            },
        )
        assert en_res.status_code == 200
        en_data = en_res.json()
        assert en_data["intent"] == "price_update"
        assert en_data["ambiguous_items"] == []
        items = {p["product_name"]: p for p in en_data["extracted_prices"]}
        assert items["Tomato"]["price"] == 35.0
        assert items["Potato"]["price"] == 25.0

    # 3. Natural filler sentence ("Today mango is 35 rupees a kilo, aloo is 25 rupees a kilo.")
    mango_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Today mango is 35 rupees a kilo, aloo is 25 rupees a kilo.",
            "language": "hi",
        },
    )
    assert mango_res.status_code == 200
    mango_data = mango_res.json()
    assert mango_data["intent"] == "price_update"
    assert len(mango_data["extracted_prices"]) == 1
    assert mango_data["extracted_prices"][0]["product_name"] == "Potato"
    assert mango_data["extracted_prices"][0]["price"] == 25.0
    assert len(mango_data["ambiguous_items"]) == 1
    assert mango_data["ambiguous_items"][0]["suggested_product"] == "Mango"
    assert mango_data["ambiguous_items"][0]["suggested_price"] == 35.0
    assert mango_data["ambiguous_items"][0]["missing_field"] == "new_product_approval"

    # 4. Reversed word order with and without commas, sentence periods, + pyaaz alias
    for phrase in (
        "35 rupees kilo tomato, 25 rupees kilo potato.",
        "35 rupees kilo tomato 25 rupees kilo potato",
        "Tomato, 35 rupees per kilo. Aloo, 25 rupee.",
    ):
        rev_res = client.post(
            "/api/voice/process",
            json={"transcript": phrase, "language": "hi"},
        )
        assert rev_res.status_code == 200
        rev_data = rev_res.json()
        assert rev_data["intent"] == "price_update"
        assert rev_data["ambiguous_items"] == []
        rev_items = {p["product_name"]: p for p in rev_data["extracted_prices"]}
        assert rev_items["Tomato"]["price"] == 35.0
        assert rev_items["Potato"]["price"] == 25.0

    pyaaz_res = client.post(
        "/api/voice/process",
        json={"transcript": "Pyaaz 40 rupees per kilo", "language": "hi"},
    )
    assert pyaaz_res.status_code == 200
    assert pyaaz_res.json()["extracted_prices"][0]["product_name"] == "Onion"
    assert pyaaz_res.json()["extracted_prices"][0]["price"] == 40.0

    # 5. Pure valid price phrase without item name must NOT be classified as unknown_item
    price_only_res = client.post(
        "/api/voice/process",
        json={"transcript": "35 Rupees per kilo", "language": "hi"},
    )
    assert price_only_res.status_code == 200
    po_data = price_only_res.json()
    assert len(po_data["ambiguous_items"]) == 1
    assert po_data["ambiguous_items"][0]["missing_field"] == "product"


def test_customer_order_incomplete_safety_and_multilingual_orders(client: TestClient):
    # Set baseline catalog prices for this scenario: Tomato = 20, Potato = 25
    confirm_prices = client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {"product_name": "Tomato", "price": 20, "unit": "kg"},
                {"product_name": "Potato", "price": 25, "unit": "kg"},
            ],
            "language": "hi",
            "broadcast_to_customers": False,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert confirm_prices.status_code == 200

    orders_before = len(client.get("/api/orders").json())
    sid = "session-plums-aloo-guard"

    # 1. Exact misrecognized phrase: "Send me 2 Kilo Plums and 1 Kilo Aloo."
    #    - Must NOT silently substitute Plums -> Tomato
    #    - Must extract Potato (1 kg x 25 = 25) and flag Plums (2 kg) for clarification
    step1 = client.post(
        "/api/voice/process",
        json={
            "transcript": "Send me 2 Kilo Plums and 1 Kilo Aloo.",
            "language": "hi",
            "customer_name": "Anita Sharma",
            "session_id": sid,
            "audio_source": "whisper_local",
        },
    )
    assert step1.status_code == 200
    d1 = step1.json()
    assert d1["intent"] == "place_order"
    assert d1["needs_clarification"] is True
    assert d1["conversation_state"] == "awaiting_clarification"
    assert d1["calculated_total"] == 25.0
    assert len(d1["extracted_orders"]) == 1
    assert d1["extracted_orders"][0]["product_name"] == "Potato"
    assert d1["extracted_orders"][0]["subtotal"] == 25.0
    assert len(d1["ambiguous_items"]) == 1
    assert d1["ambiguous_items"][0]["suggested_product"] == "Plums"
    assert d1["ambiguous_items"][0]["missing_field"] == "unknown_item"

    # 2. Saying "Haan" while Plums is still unresolved must NOT confirm an incomplete ₹25 bill
    attempt_confirm = client.post(
        "/api/voice/process",
        json={"transcript": "Haan", "language": "hi", "session_id": sid},
    )
    assert attempt_confirm.status_code == 200
    ac_data = attempt_confirm.json()
    assert ac_data["needs_clarification"] is True
    assert ac_data["executed_action"] is None
    assert len(client.get("/api/orders").json()) == orders_before

    # Direct API attempt to confirm an incomplete order must also be rejected (HTTP 400)
    bad_bill = client.post(
        "/api/orders",
        json={
            "customer_name": "Anita Sharma",
            "items": [
                {"product_name": "Potato", "quantity": 1, "unit": "kg", "unit_price": 25},
                {"product_name": "Plums", "quantity": 2, "unit": "kg", "unit_price": 0, "needs_clarification": True},
            ],
            "status": "confirmed",
        },
    )
    assert bad_bill.status_code == 400

    # 3. Customer clarifies missed item ("2 kilo tamatar") -> merges with Potato (₹25) + Tomato (₹40) = ₹65
    clarify_res = client.post(
        "/api/voice/process",
        json={"transcript": "2 kilo tamatar", "language": "hi", "session_id": sid},
    )
    assert clarify_res.status_code == 200
    cd = clarify_res.json()
    assert cd["intent"] == "place_order"
    assert cd["needs_clarification"] is False
    assert cd["conversation_state"] == "awaiting_confirmation"
    assert cd["calculated_total"] == 65.0
    by_name = {i["product_name"]: i for i in cd["extracted_orders"]}
    assert by_name["Tomato"]["quantity"] == 2.0
    assert by_name["Tomato"]["subtotal"] == 40.0
    assert by_name["Potato"]["quantity"] == 1.0
    assert by_name["Potato"]["subtotal"] == 25.0

    # Confirm complete ₹65 order
    final_confirm = client.post(
        "/api/voice/process",
        json={"transcript": "Haan", "language": "hi", "session_id": sid},
    )
    assert final_confirm.status_code == 200
    fc = final_confirm.json()
    assert fc["executed_action"] == "order_confirmed"
    assert fc["action_result"]["total_amount"] == 65.0

    # 4. Multilingual Hinglish, Hindi, Kannada, Tamil customer orders (Tomato ₹40 + Potato ₹25 = ₹65)
    for lang, phrase in [
        ("hi", "Send me 2 kilo tomato and 1 kilo aloo."),
        ("hi", "2 kilo tamatar aur 1 kilo aloo bhejo."),
        ("hi", "2 Kilo Tamatar or 1 Kilo Aloo Bhejo."),
        ("hi", "दो किलो टमाटर और एक किलो आलू भेजो"),
        ("kn", "2 kilo tomato kalisi, 1 kilo alugadde."),
        ("ta", "2 kilo thakkali anuppunga, 1 kilo urulaikizhangu."),
        ("ta", "2 Kilo Thakkali and Upunga, 1 Kilo Urulaikizhangu."),
    ]:
        res = client.post(
            "/api/voice/process",
            json={"transcript": phrase, "language": lang, "customer_name": "Walk-in Customer"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["intent"] == "place_order"
        assert data["needs_clarification"] is False
        assert data["calculated_total"] == 65.0
        items = {i["product_name"]: i for i in data["extracted_orders"]}
        assert items["Tomato"]["subtotal"] == 40.0
        assert items["Potato"]["subtotal"] == 25.0

    # 5. Onion / Pyaaz order
    onion_res = client.post(
        "/api/voice/process",
        json={"transcript": "1 kilo pyaaz bhejo", "language": "hi"},
    )
    assert onion_res.status_code == 200
    assert onion_res.json()["extracted_orders"][0]["product_name"] == "Onion"


def test_clarification_soft_mango_does_not_substitute_and_preserves_potato(
    client: TestClient, monkeypatch
):
    from app.services.speech_service import WhisperSpeechAdapter

    # Ensure Tomato = 20, Potato = 25 in test DB
    client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {"product_name": "Tomato", "price": 20, "unit": "kg"},
                {"product_name": "Potato", "price": 25, "unit": "kg"},
            ],
            "language": "hi",
            "broadcast_to_customers": False,
            "confirmed_by_shopkeeper": True,
        },
    )

    sid = "session-soft-mango-clarify"
    # 1. Initial order: "Send 2 Kilo plums and 1 Kilo Aloo."
    step1 = client.post(
        "/api/voice/process",
        json={
            "transcript": "Send 2 Kilo plums and 1 Kilo Aloo.",
            "language": "hi",
            "customer_name": "Anita Sharma",
            "session_id": sid,
            "audio_source": "whisper_local",
        },
    )
    assert step1.status_code == 200
    s1 = step1.json()
    assert s1["needs_clarification"] is True
    assert s1["extracted_orders"][0]["product_name"] == "Potato"
    assert s1["extracted_orders"][0]["subtotal"] == 25.0
    assert s1["ambiguous_items"][0]["suggested_product"] == "Plums"

    # 2. Whisper misrecognizes clarification reply as "2 kg soft mango" via /api/voice/transcribe
    #    - Verify pending_context & clarification vocabulary hints reach Whisper
    #    - Verify "soft mango" is NOT mapped to Tomato
    #    - Verify clarification remains active AND original Potato (₹25) is preserved!
    captured_prompts = []

    def mock_transcribe_soft_mango(self, audio_bytes, language, filename=None, initial_prompt=None):
        captured_prompts.append((language, initial_prompt or ""))
        return "2 kg soft mango"

    monkeypatch.setattr(WhisperSpeechAdapter, "transcribe_audio_bytes", mock_transcribe_soft_mango)
    import json as _json

    step2 = client.post(
        "/api/voice/transcribe",
        data={
            "language": "hi",
            "process_command": "true",
            "session_id": sid,
            "pending_context": _json.dumps(s1["pending_context"]),
        },
        files={"file": ("clarify1.webm", b"FAKEAUDIO1", "audio/webm")},
    )
    assert step2.status_code == 200
    s2_parsed = step2.json()["parsed_response"]
    assert captured_prompts and captured_prompts[-1][0] == "hi"
    assert "tamatar" in captured_prompts[-1][1].lower()
    assert "aloo" in captured_prompts[-1][1].lower()
    assert "pyaaz" in captured_prompts[-1][1].lower()
    assert "clarification mode active" in captured_prompts[-1][1].lower()

    assert s2_parsed["needs_clarification"] is True
    assert s2_parsed["conversation_state"] == "awaiting_clarification"
    assert s2_parsed["ambiguous_items"][0]["suggested_product"] == "Soft Mango"
    assert len(s2_parsed["extracted_orders"]) == 1
    assert s2_parsed["extracted_orders"][0]["product_name"] == "Potato"
    assert s2_parsed["extracted_orders"][0]["subtotal"] == 25.0
    assert s2_parsed["calculated_total"] == 25.0

    # 3. Customer repeats "2 kilo tamatar" (and also test bare "tamatar" variant) -> ₹40 + ₹25 = ₹65
    for reply_phrase in ("2 kilo tamatar", "tamatar"):
        def mock_transcribe_ok(self, audio_bytes, language, filename=None, initial_prompt=None, _txt=reply_phrase):
            return _txt

        monkeypatch.setattr(WhisperSpeechAdapter, "transcribe_audio_bytes", mock_transcribe_ok)
        step3 = client.post(
            "/api/voice/transcribe",
            data={
                "language": "hi",
                "process_command": "true",
                "session_id": sid,
                "pending_context": _json.dumps(s2_parsed["pending_context"]),
            },
            files={"file": ("clarify2.webm", b"FAKEAUDIO2", "audio/webm")},
        )
        assert step3.status_code == 200
        s3 = step3.json()["parsed_response"]
        assert s3["needs_clarification"] is False
        assert s3["conversation_state"] == "awaiting_confirmation"
        assert s3["calculated_total"] == 65.0
        by_name = {i["product_name"]: i for i in s3["extracted_orders"]}
        assert by_name["Tomato"]["quantity"] == 2.0
        assert by_name["Tomato"]["subtotal"] == 40.0
        assert by_name["Potato"]["quantity"] == 1.0
        assert by_name["Potato"]["subtotal"] == 25.0


def test_onion_price_update_variations_confirmation_and_isolation(client: TestClient):
    # Reset Onion to ₹38/kg baseline first
    reset_res = client.post(
        "/api/prices/confirm",
        json={
            "items": [{"product_name": "Onion", "price": 38, "unit": "kg"}],
            "language": "hi",
            "broadcast_to_customers": False,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert reset_res.status_code == 200
    initial_products = client.get("/api/products").json()
    onion_before = [p for p in initial_products if p["name"].lower() == "onion"]
    assert len(onion_before) == 1
    assert onion_before[0]["price"] == 38.0

    # 1. All phrasing variations must parse cleanly as Onion -> ₹40/kg without mutating DB
    phrases = [
        "Today onion 40 rupees kilo.",
        "Onion 40 rupees kilo",
        "Aaj onion 40 rupees kilo",
        "Onions cost 40 rupees a kilo",
        "Onion forty rupees per kg",
        "Today's onion 40 rupaye kilo",
        "Aaj pyaaz 40 रुपये kilo",
        "Today onion ₹40 per kg",
    ]
    for phrase in phrases:
        res = client.post(
            "/api/voice/process",
            json={"transcript": phrase, "language": "hi"},
        )
        assert res.status_code == 200
        d = res.json()
        assert d["intent"] == "price_update", f"Failed intent for {phrase}: {d}"
        assert d["needs_clarification"] is False, f"Unexpected clarification for {phrase}: {d}"
        assert d["requires_confirmation"] is True
        assert d["ambiguous_items"] == []
        assert len(d["extracted_prices"]) == 1
        assert d["extracted_prices"][0]["product_name"] == "Onion"
        assert d["extracted_prices"][0]["price"] == 40.0
        assert d["extracted_prices"][0]["unit"] == "kg"

    # DB must remain ₹38/kg before explicit confirmation
    mid_products = client.get("/api/products").json()
    assert next(p for p in mid_products if p["name"] == "Onion")["price"] == 38.0

    # 2. Price update clarification must stay isolated from an active customer-order clarification!
    #    Start customer order clarification, then speak "Today onion 40 rupees kilo"
    iso_sid = "session-price-order-isolation"
    order_clar = client.post(
        "/api/voice/process",
        json={
            "transcript": "Send 2 Kilo plums and 1 Kilo Aloo.",
            "language": "hi",
            "session_id": iso_sid,
        },
    )
    assert order_clar.status_code == 200
    assert order_clar.json()["conversation_state"] == "awaiting_clarification"

    onion_after_order = client.post(
        "/api/voice/process",
        json={
            "transcript": "Today onion 40 rupees kilo",
            "language": "hi",
            "session_id": iso_sid,
        },
    )
    assert onion_after_order.status_code == 200
    o_data = onion_after_order.json()
    assert o_data["intent"] == "price_update"
    assert o_data["extracted_prices"][0]["product_name"] == "Onion"
    assert o_data["extracted_prices"][0]["price"] == 40.0
    assert o_data["extracted_orders"] == []

    # 3. Confirming with "Haan" updates the existing Onion product in SQLite to ₹40/kg (no duplicates)
    confirm_res = client.post(
        "/api/voice/process",
        json={"transcript": "Haan", "language": "hi", "session_id": iso_sid},
    )
    assert confirm_res.status_code == 200
    c_data = confirm_res.json()
    assert c_data["executed_action"] == "prices_updated"

    final_products = client.get("/api/products").json()
    onion_matches = [p for p in final_products if "onion" in p["name"].lower() or "pyaaz" in p["name"].lower()]
    assert len(onion_matches) == 1
    assert onion_matches[0]["id"] == onion_before[0]["id"]
    assert onion_matches[0]["price"] == 40.0

    # Confirming by alias name without product_id also updates existing Onion rather than creating duplicate
    alias_confirm = client.post(
        "/api/prices/confirm",
        json={
            "items": [{"product_name": "pyaaz", "price": 42, "unit": "kg"}],
            "language": "hi",
            "broadcast_to_customers": False,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert alias_confirm.status_code == 200
    after_alias = client.get("/api/products").json()
    assert len([p for p in after_alias if "onion" in p["name"].lower() or "pyaaz" in p["name"].lower()]) == 1
    assert next(p for p in after_alias if p["name"] == "Onion")["price"] == 42.0


def test_multilingual_kanglish_hinglish_price_intent_and_low_confidence_safety(
    client: TestClient, monkeypatch
):
    from app.services.speech_service import WhisperSpeechAdapter

    # Baseline Onion = 42.0 from previous test; verify DB stays untouched before confirm
    baseline_onion = next(p for p in client.get("/api/products").json() if p["name"] == "Onion")["price"]

    # 1. English, Hinglish, Kanglish, Hindi, Kannada price-update phrasings must classify as price_update -> Onion 40
    price_cases = [
        ("hi", "Today onion is 40 rupees a kilo"),
        ("hi", "Rate of onion is 40 rupees per kilo"),
        ("hi", "Onion 40 rupees per kg"),
        ("hi", "Onion is Rs 40 per kg today"),
        ("hi", "Aaj pyaaz ka bhav 40 rupaye kilo hai"),
        ("hi", "Aaj pyaj 40 kilo"),
        ("hi", "Pyaaz 40 per kg hai aaj"),
        ("kn", "Ivattu eerulli 40 rupayi kg"),
        ("kn", "Ivattu onion bele 40 maadi"),
        ("kn", "Eerulli rate 40 per kg agide"),
        ("kn", "Onion ge 40 rupayi idhe"),
        ("kn", "Eerulli nalavattu rupayi"),
        ("hi", "आज प्याज 40 रुपये किलो"),
        ("kn", "ಇವತ್ತು ಈರುಳ್ಳಿ ೪೦ ರೂಪಾಯಿ ಕೆಜಿ"),
    ]
    for lang, phrase in price_cases:
        res = client.post(
            "/api/voice/process",
            json={"transcript": phrase, "language": lang},
        )
        assert res.status_code == 200
        d = res.json()
        assert d["intent"] == "price_update", f"Wrong intent for ({lang}) '{phrase}': {d}"
        assert d["requires_confirmation"] is True
        assert d["needs_clarification"] is False, f"Unexpected clarification for '{phrase}': {d}"
        assert len(d["extracted_prices"]) == 1
        assert d["extracted_prices"][0]["product_name"] == "Onion"
        assert d["extracted_prices"][0]["price"] == 40.0

    # Verify DB price still unchanged (never auto-saved without confirmation)
    assert (
        next(p for p in client.get("/api/products").json() if p["name"] == "Onion")["price"]
        == baseline_onion
    )

    # 2. Customer orders across Hinglish/Kanglish/English must remain place_order (no false positives)
    order_cases = [
        ("hi", "2 kilo onion bhejo"),
        ("hi", "2 kilo onion"),
        ("hi", "Today send me 2 kilo onion"),
        ("kn", "Ivattu eradu kilo eerulli kalisi"),
        ("hi", "Aaj 2 kilo tamatar dedo"),
        ("hi", "Aaj 2 kilo pyaaz"),
    ]
    for lang, phrase in order_cases:
        res = client.post(
            "/api/voice/process",
            json={"transcript": phrase, "language": lang},
        )
        assert res.status_code == 200
        d = res.json()
        assert d["intent"] == "place_order", f"Order misclassified for ({lang}) '{phrase}': {d}"
        assert d["extracted_prices"] == []
        assert len(d["extracted_orders"]) == 1
        assert d["extracted_orders"][0]["quantity"] == 2.0

    # 3. Inputs with bare numbers and no catalog/currency/rate signals must return unknown (not price_update)
    for noise_phrase in (
        "Hello 40",
        "Table 5",
        "Today is 40",
        "Aaj 40 logo ko bulaya",
    ):
        res = client.post(
            "/api/voice/process",
            json={"transcript": noise_phrase, "language": "kn"},
        )
        assert res.status_code == 200
        d = res.json()
        assert d["intent"] == "unknown", f"Noise phrase misclassified '{noise_phrase}': {d}"
        assert d["needs_clarification"] is True
        assert d["transcript"] == noise_phrase

    # 4. Low Whisper transcription confidence is surfaced for manual editing and blocks blind auto-confirm
    class _Seg:
        def __init__(self, text, avg_logprob, no_speech_prob, compression_ratio=1.1):
            self.text = text
            self.avg_logprob = avg_logprob
            self.no_speech_prob = no_speech_prob
            self.compression_ratio = compression_ratio

    class _Info:
        language = "kn"
        language_probability = 0.35

    meta = WhisperSpeechAdapter._score_whisper_segments(
        [_Seg("on you forty maybe", avg_logprob=-1.2, no_speech_prob=0.65)],
        detected_lang="kn",
        detected_prob=0.35,
    )
    assert meta["low_confidence"] is True
    assert meta["confidence"] < 0.65

    def mock_low_conf_transcribe(self, audio_bytes, language, filename=None, initial_prompt=None):
        self.last_transcription_metadata = meta
        return "on you 40 today"

    monkeypatch.setattr(WhisperSpeechAdapter, "transcribe_audio_bytes", mock_low_conf_transcribe)
    low_res = client.post(
        "/api/voice/transcribe",
        data={"language": "kn", "process_command": "true"},
        files={"file": ("low.webm", b"FAKEWEBM", "audio/webm")},
    )
    assert low_res.status_code == 200
    lr = low_res.json()
    assert lr["low_confidence"] is True
    assert lr["transcription_confidence"] < 0.65
    assert lr["transcript"] == "on you 40 today"
    assert lr["parsed_response"]["low_transcription_confidence"] is True
    assert lr["parsed_response"]["transcript"] == "on you 40 today"
    assert lr["parsed_response"]["executed_action"] is None

    # Even during a pending confirmation session, a low-confidence "Haan" must NOT auto-commit DB changes
    pending_sid = "session-low-conf-guard"
    start_p = client.post(
        "/api/voice/process",
        json={"transcript": "Ivattu onion bele 55 maadi", "language": "kn", "session_id": pending_sid},
    ).json()
    assert start_p["conversation_state"] == "awaiting_confirmation"
    low_confirm = client.post(
        "/api/voice/process",
        json={
            "transcript": "Haan",
            "language": "kn",
            "session_id": pending_sid,
            "transcription_confidence": 0.4,
        },
    ).json()
    assert low_confirm["executed_action"] is None
    assert low_confirm["low_transcription_confidence"] is True
    assert (
        next(p for p in client.get("/api/products").json() if p["name"] == "Onion")["price"]
        == baseline_onion
    )


def test_corrected_multi_product_currency_parsing_and_persistence(client: TestClient):
    exact_phrase = (
        "Today mango is 30 rupees a kilo, aloo is 25 rupees a kilo, onion is 40 rupees a kilo"
    )
    res = client.post(
        "/api/voice/process",
        json={"transcript": exact_phrase, "language": "hi"},
    )
    assert res.status_code == 200
    d = res.json()
    assert d["intent"] == "price_update"
    assert d["requires_confirmation"] is True

    by_name = {p["product_name"]: p for p in d["extracted_prices"]}
    assert by_name["Potato"]["price"] == 25.0
    assert by_name["Potato"]["unit"] == "kg"
    assert by_name["Onion"]["price"] == 40.0
    assert by_name["Onion"]["unit"] == "kg"

    # Mango (not yet in catalog) must be queued for explicit price-update review with ₹30/kg
    assert len(d["ambiguous_items"]) == 1
    assert d["ambiguous_items"][0]["suggested_product"] == "Mango"
    assert d["ambiguous_items"][0]["suggested_price"] == 30.0
    assert d["ambiguous_items"][0]["suggested_unit"] == "kg"
    assert d["ambiguous_items"][0]["missing_field"] == "new_product_approval"

    # Ensure currency spellings & compound tens & colon prefix do NOT create currency-named products
    for variant, expected_potato, expected_onion in [
        ("Mango 30 rupya, aloo 25 rupiya, pyaaz 40 rupees", 25.0, 40.0),
        ("Tamatar 30 rupees, aloo is twenty five rupees per kilo, onion: 40 rs.", 25.0, 40.0),
    ]:
        v_res = client.post(
            "/api/voice/process",
            json={"transcript": variant, "language": "hi"},
        )
        assert v_res.status_code == 200
        vd = v_res.json()
        assert vd["intent"] == "price_update"
        vp = {p["product_name"]: p["price"] for p in vd["extracted_prices"]}
        assert vp["Potato"] == expected_potato
        assert vp["Onion"] == expected_onion
        for amb in vd["ambiguous_items"]:
            sug = (amb.get("suggested_product") or "").lower()
            assert "rupya" not in sug and "rupiya" not in sug and "rupee" not in sug

    # Verify DB has NOT created Mango or changed prices before confirmation
    pre_products = {p["name"]: p["price"] for p in client.get("/api/products").json()}
    assert "Mango" not in pre_products

    # Confirm all 3 updates explicitly (Potato 25, Onion 40, Mango 30)
    confirm_res = client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {
                    "product_id": by_name["Potato"]["product_id"],
                    "product_name": "Potato",
                    "price": 25.0,
                    "unit": "kg",
                    "spoken_name": "Aloo",
                },
                {
                    "product_id": by_name["Onion"]["product_id"],
                    "product_name": "Onion",
                    "price": 40.0,
                    "unit": "kg",
                    "spoken_name": "Onion",
                },
                {
                    "product_id": None,
                    "product_name": "Mango",
                    "price": 30.0,
                    "unit": "kg",
                    "spoken_name": "Mango",
                },
            ],
            "language": "hi",
            "broadcast_to_customers": True,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert confirm_res.status_code == 200
    post_products = {p["name"]: (p["price"], p["unit"]) for p in client.get("/api/products").json()}
    assert post_products["Mango"] == (30.0, "kg")
    assert post_products["Potato"] == (25.0, "kg")
    assert post_products["Onion"] == (40.0, "kg")


def test_noisy_paused_devanagari_currency_and_clean_three_product_update(client: TestClient):
    # 1. Exact noisy / comma-paused transcripts including Devanagari currency transliteration ("रुपीस")
    for noisy_transcript in (
        "Today tomato, 30 rupees, kg, potato, 25",
        "Today tomato, 30 रुपीस, kg, potato, 25",
        "टुडे टमाटर, 30 रुपीस, केजी, पोटैटो, 25",
        "आज टमाटर, 30 रुपीस, किलो, आलू, 25",
    ):
        res = client.post(
            "/api/voice/process",
            json={"transcript": noisy_transcript, "language": "hi"},
        )
        assert res.status_code == 200
        d = res.json()
        assert d["intent"] == "price_update", f"Failed intent for '{noisy_transcript}': {d}"
        assert d["needs_clarification"] is False, f"Unexpected clarification for '{noisy_transcript}': {d}"
        assert d["ambiguous_items"] == []
        by_name = {p["product_name"]: (p["price"], p["unit"]) for p in d["extracted_prices"]}
        assert by_name["Tomato"] == (30.0, "kg")
        assert by_name["Potato"] == (25.0, "kg")

    # 2. Pauses between product and rate+unit across Tomato, Potato, Onion + currency safety
    paused_three = "tamatar, 30 rupaye kilo, aloo, 25 रुपीस, प्याज, 40 रुपये केजी"
    p_res = client.post(
        "/api/voice/process",
        json={"transcript": paused_three, "language": "hi"},
    )
    assert p_res.status_code == 200
    pd = p_res.json()
    assert pd["intent"] == "price_update"
    assert pd["needs_clarification"] is False
    assert pd["ambiguous_items"] == []
    assert {p["product_name"]: (p["price"], p["unit"]) for p in pd["extracted_prices"]} == {
        "Tomato": (30.0, "kg"),
        "Potato": (25.0, "kg"),
        "Onion": (40.0, "kg"),
    }

    # 3. Exact clean corrected transcript:
    #    "Today tomato 30 rupees per kilo, aloo 25 rupees per kilo, onion 40 rupees per kilo."
    clean_phrase = (
        "Today tomato 30 rupees per kilo, aloo 25 rupees per kilo, onion 40 rupees per kilo."
    )
    c_res = client.post(
        "/api/voice/process",
        json={"transcript": clean_phrase, "language": "hi"},
    )
    assert c_res.status_code == 200
    cd = c_res.json()
    assert cd["intent"] == "price_update"
    assert cd["needs_clarification"] is False
    assert cd["requires_confirmation"] is True
    assert cd["ambiguous_items"] == []
    assert {p["product_name"]: (p["price"], p["unit"]) for p in cd["extracted_prices"]} == {
        "Tomato": (30.0, "kg"),
        "Potato": (25.0, "kg"),
        "Onion": (40.0, "kg"),
    }

    # Verify DB is unchanged until confirmation (Set baseline differently first to detect update)
    client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {"product_name": "Tomato", "price": 22, "unit": "kg"},
                {"product_name": "Potato", "price": 21, "unit": "kg"},
                {"product_name": "Onion", "price": 38, "unit": "kg"},
            ],
            "language": "hi",
            "broadcast_to_customers": False,
            "confirmed_by_shopkeeper": True,
        },
    )
    before_count = len(client.get("/api/products").json())
    client.post("/api/voice/process", json={"transcript": clean_phrase, "language": "hi"})
    mid = {p["name"]: p["price"] for p in client.get("/api/products").json()}
    assert (mid["Tomato"], mid["Potato"], mid["Onion"]) == (22.0, 21.0, 38.0)

    # Confirm updated prices and verify SQLite updates existing rows without duplicates or currency products
    confirm_res = client.post(
        "/api/prices/confirm",
        json={
            "items": [
                {
                    "product_id": p["product_id"],
                    "product_name": p["product_name"],
                    "price": p["price"],
                    "unit": p["unit"],
                    "spoken_name": p["spoken_name"],
                }
                for p in cd["extracted_prices"]
            ],
            "language": "hi",
            "broadcast_to_customers": True,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert confirm_res.status_code == 200
    after_list = client.get("/api/products").json()
    assert len(after_list) == before_count
    after = {p["name"]: (p["price"], p["unit"]) for p in after_list}
    assert after["Tomato"] == (30.0, "kg")
    assert after["Potato"] == (25.0, "kg")
    assert after["Onion"] == (40.0, "kg")
    assert not any("रुपीस" in p["name"] or "rupee" in p["name"].lower() for p in after_list)


def test_english_language_price_updates_customer_orders_and_replies(
    client: TestClient, monkeypatch
):
    from app.services.speech_service import WhisperSpeechAdapter

    # 1. English price update produces English prompts, confirmation, and broadcast
    price_sid = "session-english-prices"
    p_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Today tomato is 32 rupees per kilo, potato is 24 rupees per kilo, onion is 44 rupees per kilo.",
            "language": "en",
            "session_id": price_sid,
        },
    )
    assert p_res.status_code == 200
    pd = p_res.json()
    assert pd["intent"] == "price_update"
    assert pd["language"] == "en"
    assert pd["requires_confirmation"] is True
    assert "Confirm price update?" in pd["confirmation_prompt"]
    assert "Please confirm to update prices." in pd["voice_reply"]
    assert "rupees per kg" in pd["tts_text"]
    assert {p["product_name"]: (p["price"], p["unit"]) for p in pd["extracted_prices"]} == {
        "Tomato": (32.0, "kg"),
        "Potato": (24.0, "kg"),
        "Onion": (44.0, "kg"),
    }

    # Voice confirmation ("Yes") in English executes DB update & replies in English
    confirm_voice = client.post(
        "/api/voice/process",
        json={"transcript": "Yes", "language": "en", "session_id": price_sid},
    )
    assert confirm_voice.status_code == 200
    cv = confirm_voice.json()
    assert cv["intent"] == "voice_confirmed"
    assert cv["executed_action"] == "prices_updated"
    assert "Prices have been updated" in cv["voice_reply"]
    assert "today's prices" in cv["action_result"]["broadcast_log"]["message"]

    # Direct /api/prices/confirm in English returns English confirmation reply
    direct_confirm = client.post(
        "/api/prices/confirm",
        json={
            "items": [{"product_name": "Tomato", "price": 30, "unit": "kg"}],
            "language": "en",
            "broadcast_to_customers": True,
            "confirmed_by_shopkeeper": True,
        },
    )
    assert direct_confirm.status_code == 200
    assert "Prices have been updated" in direct_confirm.json()["voice_reply"]

    # 2. English customer order produces English bill calculation & confirmation reply
    order_sid = "session-english-order"
    o_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Send 2 kg tomato and 1 kg potato",
            "language": "en",
            "customer_name": "Anita Sharma",
            "session_id": order_sid,
        },
    )
    assert o_res.status_code == 200
    od = o_res.json()
    assert od["intent"] == "place_order"
    assert od["language"] == "en"
    assert od["needs_clarification"] is False
    assert od["calculated_total"] == 84.0  # 2*30 + 1*24
    assert "Bill for Anita Sharma is 84 rupees" in od["voice_reply"]

    order_confirm = client.post(
        "/api/voice/process",
        json={"transcript": "Yes, send it", "language": "en", "session_id": order_sid},
    )
    assert order_confirm.status_code == 200
    oc = order_confirm.json()
    assert oc["executed_action"] == "order_confirmed"
    assert "Order for Anita Sharma confirmed, total is 84 rupees." == oc["voice_reply"]

    # 3. English cancellation & summary & /api/voice/transcribe with language="en"
    cancel_sid = "session-english-cancel"
    client.post(
        "/api/voice/process",
        json={"transcript": "Onion 50 rupees per kg", "language": "en", "session_id": cancel_sid},
    )
    cancel_res = client.post(
        "/api/voice/process",
        json={"transcript": "No, cancel", "language": "en", "session_id": cancel_sid},
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["executed_action"] == "cancelled"
    assert cancel_res.json()["voice_reply"] == "Cancelled. No changes were saved."

    summary_res = client.post(
        "/api/voice/process",
        json={"transcript": "Daily summary", "language": "en"},
    )
    assert summary_res.status_code == 200
    assert "new orders today" in summary_res.json()["voice_reply"]

    captured = []

    def mock_en_transcribe(self, audio_bytes, language, filename=None, initial_prompt=None):
        captured.append((language, initial_prompt or ""))
        return "Send 2 kg onion"

    monkeypatch.setattr(WhisperSpeechAdapter, "transcribe_audio_bytes", mock_en_transcribe)
    tr_res = client.post(
        "/api/voice/transcribe",
        data={"language": "en", "process_command": "true"},
        files={"file": ("en_order.webm", b"FAKEWEBM", "audio/webm")},
    )
    assert tr_res.status_code == 200
    assert tr_res.json()["language"] == "en"
    assert captured and captured[-1][0] == "en"
    assert tr_res.json()["parsed_response"]["intent"] == "place_order"
    assert tr_res.json()["parsed_response"]["extracted_orders"][0]["product_name"] == "Onion"


def test_kannada_hindi_explicit_whisper_pipeline_timeouts_and_orders_vs_prices(
    client: TestClient, monkeypatch
):
    from app.routes import voice as voice_route
    from app.services import speech_service as ss

    # 1. Explicit Kannada (kn) price update vs customer order parsing (native script + Kanglish/ASR variants)
    for phrase, expected_products in [
        ("ಇವತ್ತು ಈರುಳ್ಳಿ ೪೦ ರೂಪಾಯಿ ಕೆಜಿ, ಆಲೂಗಡ್ಡೆ ೨೫", {"Onion": 40.0, "Potato": 25.0}),
        ("Ivattu eerulli 40 rupayi kg, alugadde 25", {"Onion": 40.0, "Potato": 25.0}),
        ("Today onion 40 rupis kilo", {"Onion": 40.0}),
    ]:
        res = client.post("/api/voice/process", json={"transcript": phrase, "language": "kn"})
        assert res.status_code == 200
        d = res.json()
        assert d["intent"] == "price_update", f"Expected price_update for '{phrase}': {d}"
        assert {p["product_name"]: p["price"] for p in d["extracted_prices"]} == expected_products

    for order_phrase in (
        "೨ ಕಿಲೋ ಟೊಮೇಟೊ ಕಳಿಸಿ, ೧ ಕಿಲೋ ಆಲೂಗಡ್ಡೆ",
        "2 kilo tomato kalisi, 1 kilo alugadde",
        "2 kilo tamatar or 1 kilo aloo birjo",
    ):
        o_res = client.post("/api/voice/process", json={"transcript": order_phrase, "language": "kn"})
        assert o_res.status_code == 200
        od = o_res.json()
        assert od["intent"] == "place_order", f"Expected place_order for '{order_phrase}': {od}"
        assert {o["product_name"]: o["quantity"] for o in od["extracted_orders"]} == {
            "Tomato": 2.0,
            "Potato": 1.0,
        }

    # 2. Verify WhisperSpeechAdapter passes explicit language="kn" first (not forced None first)
    #    and preserves native Kannada script output.
    transcribe_calls = []

    class _Seg:
        def __init__(self, text, avg_logprob=-0.22, no_speech_prob=0.05):
            self.text = text
            self.avg_logprob = avg_logprob
            self.no_speech_prob = no_speech_prob
            self.compression_ratio = 1.0

    class _Info:
        def __init__(self, lang, prob):
            self.language = lang
            self.language_probability = prob

    class _FakeModel:
        def transcribe(self, waveform, language=None, **kwargs):
            transcribe_calls.append((language, kwargs.get("max_new_tokens"), kwargs.get("condition_on_previous_text")))
            return [_Seg("ಇವತ್ತು ಈರುಳ್ಳಿ ೪೦ ರೂಪಾಯಿ ಕೆಜಿ")], _Info(language or "kn", 0.96)

    import numpy as np

    monkeypatch.setattr(ss, "_decode_audio_to_float32_mono_16k", lambda **kw: np.zeros(1600, dtype=np.float32))
    adapter = ss.WhisperSpeechAdapter()
    monkeypatch.setattr(adapter, "_get_model", lambda: _FakeModel())

    kn_text = adapter.transcribe_audio_bytes(b"FAKEAUDIO", language="kn", filename="kn.webm")
    assert kn_text == "ಇವತ್ತು ಈರುಳ್ಳಿ ೪೦ ರೂಪಾಯಿ ಕೆಜಿ"
    assert transcribe_calls[0][0] == "kn"
    assert transcribe_calls[0][1] == 96
    assert transcribe_calls[0][2] is False
    assert adapter.last_transcription_metadata["detected_language"] == "kn"

    # 3. Timeout & backend error responses on /api/voice/transcribe return clean HTTP errors (never hang)
    def slow_transcribe(*args, **kwargs):
        import time as _time
        _time.sleep(0.25)
        return "should timeout"

    monkeypatch.setattr(ss.WhisperSpeechAdapter, "transcribe_audio_bytes", slow_transcribe)
    monkeypatch.setattr(voice_route, "TRANSCRIBE_TIMEOUT_SECONDS", 0.05)
    timeout_res = client.post(
        "/api/voice/transcribe",
        data={"language": "kn"},
        files={"file": ("slow.webm", b"FAKEWEBM", "audio/webm")},
    )
    assert timeout_res.status_code == 504
    assert "timed out" in timeout_res.json()["detail"].lower()

    def crash_transcribe(*args, **kwargs):
        raise RuntimeError("Simulated Whisper runtime crash")

    monkeypatch.setattr(ss.WhisperSpeechAdapter, "transcribe_audio_bytes", crash_transcribe)
    err_res = client.post(
        "/api/voice/transcribe",
        data={"language": "hi"},
        files={"file": ("crash.webm", b"FAKEWEBM", "audio/webm")},
    )
    assert err_res.status_code == 500
    assert "Simulated Whisper runtime crash" in err_res.json()["detail"]


def test_kannada_noisy_kanglish_and_script_recognition_and_safety(client):
    # 1. Exact noisy Whisper transcript: "ivattu, tomato, price, ipad... alupraise muvatu." (conf 0.41)
    # Should extract Potato at 30.0, ask price for Tomato without inventing one,
    # flag low_transcription_confidence, and NEVER treat "ipad" or "Alupraise" as new products.
    noisy_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "ivattu, tomato, price, ipad... alupraise muvatu.",
            "language": "kn",
            "transcription_confidence": 0.41,
        },
    )
    assert noisy_res.status_code == 200
    noisy_data = noisy_res.json()
    assert noisy_data["intent"] == "price_update"
    assert noisy_data["low_transcription_confidence"] is True
    assert noisy_data["requires_confirmation"] is True

    noisy_prices = {item["product_name"]: item["price"] for item in noisy_data["extracted_prices"]}
    assert noisy_prices == {"Potato": 30.0}

    ambiguous_fields = [
        (item.get("suggested_product"), item.get("missing_field"), item.get("spoken_text"))
        for item in noisy_data["ambiguous_items"]
    ]
    assert ("Tomato", "price", "tomato") in ambiguous_fields
    assert not any(
        item.get("missing_field") == "new_product_approval"
        for item in noisy_data["ambiguous_items"]
    )
    assert not any(
        "ipad" in (item.get("spoken_text") or "").lower()
        or "ipad" in (item.get("suggested_product") or "").lower()
        for item in noisy_data["ambiguous_items"]
    )

    # Confirm Potato remained untouched at ₹30/kg or catalog price (not mutated before confirm)
    catalog_before = {p["name"]: p["price"] for p in client.get("/api/products").json()}
    assert catalog_before["Tomato"] == 30.0

    # 2. Hyphenated / cleanly transcribed Kanglish price update: "ivattu tomato price ippattu, alug-price muvattu."
    clean_kanglish = client.post(
        "/api/voice/process",
        json={
            "transcript": "ivattu tomato price ippattu, alug-price muvattu.",
            "language": "kn",
            "transcription_confidence": 0.67,
        },
    )
    assert clean_kanglish.status_code == 200
    ck_data = clean_kanglish.json()
    assert ck_data["intent"] == "price_update"
    assert ck_data["low_transcription_confidence"] is False
    assert ck_data["ambiguous_items"] == []
    ck_prices = {item["product_name"]: item["price"] for item in ck_data["extracted_prices"]}
    assert ck_prices == {"Tomato": 20.0, "Potato": 30.0}

    # 3. Kannada onion alias ("eerulli") + dropped geminate ("nalvatu", "muvatu")
    eerulli_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Ivattu eerulli nalvatu rupayi kg, tomato muvatu",
            "language": "kn",
            "transcription_confidence": 0.72,
        },
    )
    assert eerulli_res.status_code == 200
    ee_data = eerulli_res.json()
    assert ee_data["intent"] == "price_update"
    ee_prices = {item["product_name"]: item["price"] for item in ee_data["extracted_prices"]}
    assert ee_prices == {"Onion": 40.0, "Tomato": 30.0}

    # 4. Low-confidence unknown gibberish + price must NOT propose creating a new product
    gibberish_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "ivattu zyxfoo 40 rupayi",
            "language": "kn",
            "transcription_confidence": 0.41,
        },
    )
    assert gibberish_res.status_code == 200
    gib_data = gibberish_res.json()
    assert gib_data["low_transcription_confidence"] is True
    assert not any(
        item.get("missing_field") == "new_product_approval"
        for item in gib_data["ambiguous_items"]
    )
    assert any(
        item.get("missing_field") == "unknown_item"
        for item in gib_data["ambiguous_items"]
    )

    # 5. Kannada customer order still routes to place_order cleanly (with Kanglish numbers & aliases)
    kn_order = client.post(
        "/api/voice/process",
        json={
            "transcript": "Eradu kilo tomato kalisi, ondu kilo eerulli",
            "language": "kn",
            "transcription_confidence": 0.85,
        },
    )
    assert kn_order.status_code == 200
    ko_data = kn_order.json()
    assert ko_data["intent"] == "place_order"
    assert ko_data["requires_confirmation"] is True
    ko_qtys = {item["product_name"]: item["quantity"] for item in ko_data["extracted_orders"]}
    assert ko_qtys == {"Tomato": 2.0, "Onion": 1.0}

    # 6. Native Kannada script price update with numerals and aliases
    kn_script = client.post(
        "/api/voice/process",
        json={
            "transcript": "ಇವತ್ತು ಆಲೂಗಡ್ಡೆ ೨೮ ರೂಪಾಯಿ ಕೆಜಿ, ಈರುಳ್ಳಿ ೪೨ ರೂಪಾಯಿ ಕೆಜಿ",
            "language": "kn",
            "transcription_confidence": 0.88,
        },
    )
    assert kn_script.status_code == 200
    ks_data = kn_script.json()
    assert ks_data["intent"] == "price_update"
    ks_prices = {item["product_name"]: item["price"] for item in ks_data["extracted_prices"]}
    assert ks_prices == {"Potato": 28.0, "Onion": 42.0}


def test_demo_upi_qr_payment_dynamic_amount_and_status_handling(client):
    # Ensure default shop settings are Awaaz Dukaan and reset Tomato/Onion rates deterministically
    products = {p["name"]: p for p in client.get("/api/products").json()}
    tomato = products["Tomato"]
    onion = products["Onion"]

    # Place a voice customer order dynamically (distinct total != 65)
    voice_res = client.post(
        "/api/voice/process",
        json={
            "transcript": "Send 3 kg tomato and 2 kg onion",
            "language": "en",
            "customer_name": "Kiran Rao",
        },
    )
    assert voice_res.status_code == 200
    vdata = voice_res.json()
    assert vdata["intent"] == "place_order"
    expected_total = round(3 * tomato["price"] + 2 * onion["price"], 2)
    assert expected_total != 65.0
    assert vdata["calculated_total"] == expected_total

    # Create order initially as pending — demo QR & demo payment MUST be blocked until confirmed
    pending_order = client.post(
        "/api/orders",
        json={
            "customer_name": "Kiran Rao",
            "raw_transcript": vdata["transcript"],
            "status": "pending",
            "items": [
                {
                    "product_id": item["product_id"],
                    "product_name": item["product_name"],
                    "quantity": item["quantity"],
                    "unit": item["unit"],
                    "unit_price": item["unit_price"],
                }
                for item in vdata["extracted_orders"]
            ],
        },
    )
    assert pending_order.status_code == 201
    order_obj = pending_order.json()
    order_id = order_obj["id"]
    assert order_obj["status"] == "pending"
    assert order_obj["payment_status"] == "unpaid"

    blocked_qr = client.get(f"/api/orders/{order_id}/demo-qr")
    assert blocked_qr.status_code == 400
    blocked_pay = client.post(f"/api/orders/{order_id}/demo-payment")
    assert blocked_pay.status_code == 400

    # Shopkeeper confirms order
    confirmed_res = client.put(
        f"/api/orders/{order_id}/status",
        json={"status": "confirmed"},
    )
    assert confirmed_res.status_code == 200
    assert confirmed_res.json()["status"] == "confirmed"

    # Fetch non-payable demo QR payload with dynamic amount
    qr_res = client.get(f"/api/orders/{order_id}/demo-qr")
    assert qr_res.status_code == 200
    qr = qr_res.json()
    assert qr["order_id"] == order_id
    assert qr["order_status"] == "confirmed"
    assert qr["amount"] == expected_total
    assert qr["upi_id"] == "awaazdukaan@demo"
    assert qr["is_demo"] is True
    assert qr["is_real_upi_uri"] is False
    assert "DEMO PAYMENT" in qr["disclaimer"]
    assert "NO REAL MONEY" in qr["disclaimer"]
    assert not qr["qr_payload"].lower().startswith("upi://")
    assert f"AMOUNT:INR_{expected_total:.2f}" in qr["qr_payload"]
    assert "DEMO" in qr["qr_payload"]

    # Simulate Payment Success
    pay_res = client.post(f"/api/orders/{order_id}/demo-payment")
    assert pay_res.status_code == 200
    paid = pay_res.json()
    assert paid["status"] == "confirmed"  # Order status stays confirmed cleanly
    assert paid["payment_status"] == "demo_paid"
    assert paid["payment_method"] == "UPI (Demo)"
    assert paid["payment_upi_id"] == "awaazdukaan@demo"
    assert paid["payment_reference"].startswith(f"DEMO-TXN-{order_id:04d}-")
    assert paid["paid_amount"] == expected_total
    assert paid["paid_at"] is not None

    # Repeat POST is idempotent and preserves the existing demo reference
    pay_again = client.post(f"/api/orders/{order_id}/demo-payment")
    assert pay_again.status_code == 200
    assert pay_again.json()["payment_reference"] == paid["payment_reference"]

    # Persists in GET /api/orders
    listed = next(o for o in client.get("/api/orders").json() if o["id"] == order_id)
    assert listed["payment_status"] == "demo_paid"
    assert listed["payment_reference"] == paid["payment_reference"]
    assert listed["paid_amount"] == expected_total


