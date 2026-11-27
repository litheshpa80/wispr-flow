"""Voice processing and explicit price confirmation routes."""

from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.models import Product
from app.schemas.schemas import (
    PriceConfirmRequest,
    PriceConfirmResponse,
    VoiceProcessRequest,
    VoiceProcessResponse,
)
from app.services.speech_service import (
    VoiceCommandParser,
    WhisperSpeechAdapter,
    WhisperUnavailableError,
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
    db: Session = Depends(get_db),
) -> dict:
    """Transcribe uploaded audio with optional local faster-whisper and optionally parse it."""
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded audio file is empty.",
        )

    lang_code = language if language in ("hi", "kn", "ta", "en") else "hi"
    products = db.query(Product).all()
    catalog_terms = ", ".join(p.name for p in products[:20])
    domain_prompt = (
        f"Kirana shop items: {catalog_terms}. "
        "Tamatar, Aloo, Pyaz, Thakkali, Urulaikizhangu, Eerulli, Rupees, Kilo."
    )

    adapter = WhisperSpeechAdapter()
    try:
        transcript = adapter.transcribe_audio_bytes(
            audio_bytes=audio_bytes,
            language=lang_code,
            filename=file.filename,
            initial_prompt=domain_prompt,
        )
    except WhisperUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    if not transcript:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No speech detected in the uploaded audio clip.",
        )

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
            )
        )

    return {
        "transcript": transcript,
        "language": lang_code,
        "engine": adapter.engine_name,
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

    if payload.language == "kn":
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
