"""Voice processing and explicit price confirmation routes."""

import asyncio
import logging
import os
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)
TRANSCRIBE_TIMEOUT_SECONDS = float(os.getenv("WHISPER_TIMEOUT_SECONDS", "25"))

from app.database.session import get_db
from app.models.models import Product
from app.schemas.schemas import (
    PriceConfirmRequest,
    PriceConfirmResponse,
    VoicePendingContext,
    VoiceProcessRequest,
    VoiceProcessResponse,
)
from app.services.speech_service import (
    AudioDecodeError,
    VoiceCommandParser,
    WhisperSpeechAdapter,
    WhisperUnavailableError,
    get_pending_session,
    get_speech_provider_status,
)
from app.services.transaction_service import execute_price_confirmation

router = APIRouter(tags=["voice"])


@router.get("/api/voice/status")
def voice_provider_status() -> dict:
    """Return active speech provider configuration and local Whisper readiness."""
    return get_speech_provider_status()


@router.post("/api/voice/transcribe")
async def transcribe_voice_audio(
    file: UploadFile = File(...),
    language: str = Form("hi"),
    process_command: bool = Form(True),
    session_id: Optional[str] = Form(None),
    role: str = Form("auto"),
    customer_name: Optional[str] = Form(None),
    pending_context: Optional[str] = Form(None),
    db: Session = Depends(get_db),
) -> dict:
    """Transcribe uploaded audio with optional local faster-whisper and optionally parse it."""
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded audio file is empty.",
        )

    parsed_pending: Optional[VoicePendingContext] = None
    if pending_context and pending_context.strip():
        try:
            parsed_pending = VoicePendingContext.model_validate_json(pending_context)
        except Exception:
            parsed_pending = None
    if parsed_pending is None and session_id:
        parsed_pending = get_pending_session(session_id)

    lang_code = language if language in ("hi", "kn", "ta", "en") else "hi"
    products = db.query(Product).all()
    catalog_terms = ", ".join(p.name for p in products[:12])
    # Keep prompts concise and ASCII/romanized-heavy so faster-whisper BPE tokens stay compact
    # and never stall Kannada/Hindi CPU decoding.
    lang_vocab_hints = {
        "hi": (
            "Hindi/Hinglish kirana: tamatar, tomato, aloo, potato, pyaaz, onion, "
            "doodh, chawal, cheeni, kilo, kg, litre, rupees, rupaye, rate, aaj, bhejo, haan, nahi."
        ),
        "kn": (
            "Kannada/Kanglish kirana: tomato, potato, onion, aloo, alugadde, eerulli, haalu, akki, "
            "ippattu, muvattu, nalavattu, aivattu, ondu, eradu, mooru, hattu, "
            "bele, rupayi, kilo, kg, rate, price, ivattu, maadi, kalisi, beku, howdu, beda."
        ),
        "ta": (
            "Tamil/Tanglish kirana: thakkali, tomato, urulaikizhangu, potato, vengayam, onion, "
            "paal, arisi, vilai, rooba, kilo, kg, rate, innikku, anuppunga, venum, aama, vendaam."
        ),
        "en": (
            "English kirana: tomato, potato, onion, milk, rice, toor dal, sugar, coriander, "
            "kilo, kg, litre, rupees, rate, price, per kg, today, send, order, yes, confirm, cancel."
        ),
    }
    clarification_hint = ""
    if parsed_pending is not None:
        clarification_hint = (
            " Clarification mode active: tomato, tamatar, potato, aloo, alugadde, onion, pyaaz, eerulli."
        )
    domain_prompt = (
        f"Kirana catalog: {catalog_terms}. "
        + lang_vocab_hints.get(lang_code, lang_vocab_hints["en"])
        + clarification_hint
    )

    logger.info(
        "Audio transcribe request received (lang=%s, bytes=%d, filename=%s)",
        lang_code,
        len(audio_bytes),
        file.filename,
    )

    adapter = WhisperSpeechAdapter()
    try:
        transcript = await asyncio.wait_for(
            run_in_threadpool(
                adapter.transcribe_audio_bytes,
                audio_bytes=audio_bytes,
                language=lang_code,
                filename=file.filename,
                initial_prompt=domain_prompt,
            ),
            timeout=TRANSCRIBE_TIMEOUT_SECONDS,
        )
    except asyncio.TimeoutError as exc:
        logger.warning(
            "Whisper audio transcription timed out after %.1fs (lang=%s)",
            TRANSCRIBE_TIMEOUT_SECONDS,
            lang_code,
        )
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=(
                f"Audio transcription timed out after {int(TRANSCRIBE_TIMEOUT_SECONDS)}s "
                "for local Whisper. Try a shorter clip, Browser Speech, or manual input."
            ),
        ) from exc
    except WhisperUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except (AudioDecodeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Audio transcription failed (lang=%s)", lang_code)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Audio transcription failed: {exc}",
        ) from exc

    if not transcript:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No speech detected in the uploaded audio clip.",
        )

    trans_meta = getattr(adapter, "last_transcription_metadata", None) or {}
    trans_conf = trans_meta.get("confidence")
    low_conf = bool(trans_meta.get("low_confidence", False))

    parsed_response: Optional[VoiceProcessResponse] = None
    if process_command:
        parser = VoiceCommandParser(db)
        parsed_response = parser.parse(
            VoiceProcessRequest(
                transcript=transcript,
                language=lang_code,  # type: ignore[arg-type]
                role=role if role in ("auto", "shopkeeper", "customer") else "auto",  # type: ignore[arg-type]
                customer_name=customer_name,
                session_id=session_id,
                audio_source="whisper_local",
                pending_context=parsed_pending,
                transcription_confidence=trans_conf,
            )
        )

    return {
        "transcript": transcript,
        "language": lang_code,
        "engine": adapter.engine_name,
        "transcription_confidence": trans_conf,
        "low_confidence": low_conf,
        "detected_language": trans_meta.get("detected_language"),
        "parsed_response": parsed_response.model_dump() if parsed_response else None,
    }


@router.post("/api/voice/process", response_model=VoiceProcessResponse)
def process_voice_command(
    payload: VoiceProcessRequest, db: Session = Depends(get_db)
) -> VoiceProcessResponse:
    """Parse a transcribed or simulated voice command with conversational state support."""
    parser = VoiceCommandParser(db)
    return parser.parse(payload)


@router.post("/api/prices/confirm", response_model=PriceConfirmResponse)
def confirm_and_publish_prices(
    payload: PriceConfirmRequest, db: Session = Depends(get_db)
) -> PriceConfirmResponse:
    """Persist confirmed shopkeeper price updates and log a simulated customer broadcast."""
    if not payload.confirmed_by_shopkeeper:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit shopkeeper confirmation is required before publishing prices.",
        )

    updated_products, broadcast_log = execute_price_confirmation(
        db=db,
        items=payload.items,
        language=payload.language,
        broadcast_to_customers=payload.broadcast_to_customers,
    )

    if payload.language == "en":
        voice_reply = (
            "Prices have been updated and the price list has been sent to saved customers."
        )
    elif payload.language == "kn":
        voice_reply = "ಬೆಲೆಗಳು ಅಪ್‌ಡೇಟ್ ಆಗಿವೆ ಮತ್ತು ಗ್ರಾಹಕರಿಗೆ ಲಿಸ್ಟ್ ಕಳುಹಿಸಲಾಗಿದೆ."
    elif payload.language == "ta":
        voice_reply = "விலைகள் புதுப்பிக்கப்பட்டன, வாடிக்கையாளர்களுக்கு பட்டியல் அனுப்பப்பட்டது."
    else:
        voice_reply = (
            "दाम अपडेट हो गए हैं और सेव किए गए ग्राहकों को प्राइस लिस्ट भेज दी गई है।"
        )

    return PriceConfirmResponse(
        updated_products=updated_products,
        broadcast_sent=payload.broadcast_to_customers,
        broadcast_log=broadcast_log,
        voice_reply=voice_reply,
    )
