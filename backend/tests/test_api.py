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
    assert set(status_data["supported_languages"]) == {"hi", "kn", "ta"}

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
