"""Speech processing layer and deterministic multilingual command parser.

Designed so a Whisper audio transcription backend (e.g. faster-whisper or
openai-whisper) can be plugged into `WhisperSpeechAdapter` without changing
downstream parsing or route contracts.
"""

from abc import ABC, abstractmethod
from difflib import SequenceMatcher
import importlib.util
import io
import os
from pathlib import Path
import re
import tempfile
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models.models import Customer, Product
from app.schemas.schemas import (
    AmbiguousItem,
    ExtractedOrderItem,
    ExtractedPriceItem,
    OrderCreate,
    OrderItemCreate,
    PriceConfirmItem,
    VoicePendingContext,
    VoiceProcessRequest,
    VoiceProcessResponse,
)
from app.services.stats_service import compute_dashboard_stats
from app.services.transaction_service import (
    execute_order_creation,
    execute_price_confirmation,
)

# Optional in-memory conversational context store keyed by session_id
_VOICE_SESSION_STORE: Dict[str, VoicePendingContext] = {}


def get_pending_session(session_id: Optional[str]) -> Optional[VoicePendingContext]:
    """Return any stored pending conversational context for a voice session."""
    if not session_id:
        return None
    return _VOICE_SESSION_STORE.get(session_id)

CONFIRM_TOKENS = {
    "haan", "ha", "han", "hanji", "yes", "yeah", "yep", "ok", "okay", "confirm",
    "bhejo", "send", "publish", "howdu", "houdu", "haudu", "maadi", "kalsi", "kalisi",
    "aama", "aamam", "aam", "sari", "seri", "anuppunga", "pannunga", "karo",
    "हाँ", "हां", "भेज", "हौदु", "ಹೌದು", "ಸರಿ", "ಕಳಿಸಿ", "ಮಾಡಿ",
    "ஆமா", "ஆமாம்", "ஆம்", "சரி", "அனுப்புங்க", "பண்ணுங்க",
}

CONFIRM_PHRASES = (
    "bhej do", "send it", "hey send it", "kar do", "theek hai", "thik hai",
    "update karo", "confirm karo", "confirm maadi", "confirm pannunga",
    "भेज दो", "ठीक है", "कर दो",
)

CANCEL_TOKENS = {
    "nahi", "na", "no", "nope", "cancel", "mat", "ruko", "stop",
    "beda", "byada", "benda", "vendaam", "vendam", "venam", "illa", "illai",
    "नहीं", "मत", "कैंसल", "रोको", "ಬೇಡ", "ನಿಲ್ಲಿಸಿ", "வேண்டாம்", "இல்லை", "நிறுத்து",
}

CANCEL_PHRASES = (
    "cancel it", "no cancel", "mat bhejo", "rehne do", "cancel karo",
    "cancel maadi", "cancel pannunga", "मत भेजो", "रहने दो",
)


class BaseSpeechAdapter(ABC):
    """Abstract interface for speech-to-text providers."""

    @property
    @abstractmethod
    def engine_name(self) -> str:
        """Identifier for the active speech engine."""

    @abstractmethod
    def transcribe_or_normalize(self, transcript: str, language: str) -> str:
        """Return normalized text from audio/transcript input."""


class WhisperUnavailableError(RuntimeError):
    """Raised when faster-whisper is not installed or cannot load a local model."""


class AudioDecodeError(ValueError):
    """Raised when uploaded audio cannot be decoded into a valid mono 16 kHz waveform."""


def _decode_audio_to_float32_mono_16k(
    audio_bytes: bytes,
    filename: Optional[str] = None,
) -> Any:
    """Decode uploaded audio bytes to a mono 16 kHz float32 NumPy waveform via PyAV.

    Avoids faster-whisper's internal ``av.open(..., metadata_errors="ignore")`` call,
    which raises ``TypeError`` on PyAV >= 17 (including av==19.x).
    """
    try:
        import av
        import numpy as np
    except ImportError as exc:
        raise WhisperUnavailableError(
            "Audio decoding dependencies (av/numpy) for faster-whisper are missing."
        ) from exc

    suffix = Path(filename).suffix if filename and Path(filename).suffix else ".webm"
    tmp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(audio_bytes)
            tmp_path = tmp.name

        resampler = av.audio.resampler.AudioResampler(
            format="s16",
            layout="mono",
            rate=16000,
        )
        pcm_buffer = io.BytesIO()
        try:
            with av.open(tmp_path, mode="r") as container:
                if not container.streams.audio:
                    raise AudioDecodeError("Uploaded file does not contain an audio stream.")
                for frame in container.decode(audio=0):
                    for resampled in resampler.resample(frame):
                        pcm_buffer.write(resampled.to_ndarray().tobytes())
                for resampled in resampler.resample(None):
                    pcm_buffer.write(resampled.to_ndarray().tobytes())
        except AudioDecodeError:
            raise
        except Exception as exc:
            raise AudioDecodeError(f"Could not decode uploaded audio: {exc}") from exc

        pcm_bytes = pcm_buffer.getvalue()
        if not pcm_bytes:
            raise AudioDecodeError("Uploaded audio contains no decodable audio frames.")

        waveform = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
        if waveform.size == 0:
            raise AudioDecodeError("Uploaded audio contains zero samples.")
        return waveform
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


class WhisperSpeechAdapter(BaseSpeechAdapter):
    """Local offline Whisper speech-to-text adapter backed by faster-whisper.

    Models are lazy-loaded only on explicit transcription requests so normal
    application startup never downloads large weights.
    """

    _cached_models: Dict[str, Any] = {}

    def __init__(
        self,
        model_size: Optional[str] = None,
        device: Optional[str] = None,
        compute_type: Optional[str] = None,
    ) -> None:
        self.model_size = model_size or os.getenv("WHISPER_MODEL_SIZE", "small")
        self.device = device or os.getenv("WHISPER_DEVICE", "cpu")
        self.compute_type = compute_type or os.getenv("WHISPER_COMPUTE_TYPE", "int8")

    @property
    def engine_name(self) -> str:
        return f"faster-whisper ({self.model_size})"

    @classmethod
    def is_available(cls) -> bool:
        return importlib.util.find_spec("faster_whisper") is not None

    def _get_model(self) -> Any:
        cache_key = f"{self.model_size}:{self.device}:{self.compute_type}"
        if cache_key in self._cached_models:
            return self._cached_models[cache_key]

        try:
            from faster_whisper import WhisperModel  # type: ignore import-not-found
        except ImportError as exc:
            raise WhisperUnavailableError(
                "Optional faster-whisper package is not installed. "
                "Install backend/requirements-whisper.txt or use Browser STT / Demo Mode."
            ) from exc

        try:
            model = WhisperModel(
                self.model_size,
                device=self.device,
                compute_type=self.compute_type,
            )
        except Exception as exc:  # pragma: no cover - depends on local model cache/network
            raise WhisperUnavailableError(
                f"Could not initialize local Whisper model '{self.model_size}': {exc}"
            ) from exc

        self._cached_models[cache_key] = model
        return model

    def transcribe_audio_bytes(
        self,
        audio_bytes: bytes,
        language: str,
        filename: Optional[str] = None,
        initial_prompt: Optional[str] = None,
    ) -> str:
        """Transcribe uploaded audio bytes (webm/wav/ogg/mp3) using faster-whisper."""
        if not audio_bytes:
            raise ValueError("Uploaded audio payload is empty.")

        model = self._get_model()
        audio_waveform = _decode_audio_to_float32_mono_16k(
            audio_bytes=audio_bytes,
            filename=filename,
        )
        preferred_lang = language if language in ("hi", "kn", "ta", "en") else None

        # Treat selected UI language as a preference, not a hard transcription lock,
        # so English/Hinglish/code-mixed speech transcribes accurately in any mode,
        # while explicitly staying in transcribe mode (never translating).
        segments, info = model.transcribe(
            audio_waveform,
            language=None,
            task="transcribe",
            initial_prompt=initial_prompt,
            vad_filter=True,
            beam_size=5,
        )
        segment_list = list(segments)
        detected_lang = getattr(info, "language", None)
        detected_prob = float(getattr(info, "language_probability", 0.0) or 0.0)

        if preferred_lang and (
            detected_lang not in ("en", "hi", "kn", "ta") or detected_prob < 0.50
        ):
            fallback_segments, _ = model.transcribe(
                audio_waveform,
                language=preferred_lang,
                task="transcribe",
                initial_prompt=initial_prompt,
                vad_filter=True,
                beam_size=5,
            )
            fallback_list = list(fallback_segments)
            if fallback_list:
                segment_list = fallback_list

        transcript = " ".join(
            seg.text.strip() for seg in segment_list if getattr(seg, "text", "").strip()
        )
        return " ".join(transcript.split())

    def transcribe_or_normalize(self, transcript: str, language: str) -> str:
        return " ".join(transcript.strip().split())


class BrowserTranscriptAdapter(BaseSpeechAdapter):
    """Adapter for Web Speech API, simulated demo phrases, and text fallback."""

    def __init__(self, source: str = "simulated") -> None:
        self._source = source

    @property
    def engine_name(self) -> str:
        labels = {
            "browser_stt": "Browser Web Speech API",
            "simulated": "Simulated Voice Demo",
            "text_fallback": "Text Input Fallback",
            "whisper_local": "Local faster-whisper Audio STT",
            "whisper_stub": "Whisper-Ready Adapter",
        }
        return labels.get(self._source, "Browser / Simulated Transcript")

    def transcribe_or_normalize(self, transcript: str, language: str) -> str:
        return " ".join(transcript.strip().split())


def get_speech_adapter(source: str) -> BaseSpeechAdapter:
    """Factory returning the appropriate speech adapter."""
    if source in ("whisper_stub", "whisper_local"):
        return WhisperSpeechAdapter()
    return BrowserTranscriptAdapter(source=source)


def get_speech_provider_status() -> dict:
    """Report configurable speech provider settings without downloading models."""
    configured = os.getenv("SPEECH_PROVIDER", "auto").strip().lower()
    if configured not in ("auto", "browser", "whisper"):
        configured = "auto"
    return {
        "configured_provider": configured,
        "whisper_installed": WhisperSpeechAdapter.is_available(),
        "whisper_model_size": os.getenv("WHISPER_MODEL_SIZE", "small"),
        "supported_languages": ["hi", "kn", "ta"],
        "fallback_engine": "browser_stt",
        "requires_api_key": False,
    }


# Multilingual number words -> numeric values (Romanized + Devanagari + Kannada + Tamil)
NUMBER_WORDS: Dict[str, float] = {
    "quarter": 0.25, "paav": 0.25, "pao": 0.25, "पाव": 0.25, "ಕಾಲು": 0.25, "கால்": 0.25,
    "half": 0.5, "aadha": 0.5, "adha": 0.5, "ardha": 0.5, "arai": 0.5,
    "आधा": 0.5, "अर्धा": 0.5, "ಅರ್ಧ": 0.5, "அரை": 0.5,
    "dedh": 1.5, "डेढ़": 1.5, "ಒಂದೂವರೆ": 1.5, "ஒன்றரை": 1.5,
    "dhai": 2.5, "ढाई": 2.5, "ಎರಡೂವರೆ": 2.5, "இரண்டரை": 2.5,
    "one": 1.0, "ek": 1.0, "ondu": 1.0, "onnu": 1.0, "oru": 1.0,
    "एक": 1.0, "ಒಂದು": 1.0, "ஒன்று": 1.0, "ஒரு": 1.0, "ஒண்ணு": 1.0,
    "two": 2.0, "do": 2.0, "eradu": 2.0, "rendu": 2.0,
    "दो": 2.0, "ಎರಡು": 2.0, "இரண்டு": 2.0, "ரெண்டு": 2.0,
    "three": 3.0, "teen": 3.0, "tin": 3.0, "mooru": 3.0, "moonu": 3.0,
    "तीन": 3.0, "ಮೂರು": 3.0, "மூன்று": 3.0, "மூணு": 3.0,
    "four": 4.0, "char": 4.0, "chaar": 4.0, "nalku": 4.0, "naalu": 4.0,
    "चार": 4.0, "ನಾಲ್ಕು": 4.0, "நான்கு": 4.0, "நாலு": 4.0,
    "five": 5.0, "paanch": 5.0, "panch": 5.0, "aidu": 5.0, "anju": 5.0,
    "पांच": 5.0, "पाँच": 5.0, "ಐದು": 5.0, "ஐந்து": 5.0, "அஞ்சு": 5.0,
    "six": 6.0, "chhah": 6.0, "aaru": 6.0, "छह": 6.0, "ಆರು": 6.0, "ஆறு": 6.0,
    "seven": 7.0, "saat": 7.0, "elu": 7.0, "ezhu": 7.0, "सात": 7.0, "ಏಳು": 7.0, "ஏழு": 7.0,
    "eight": 8.0, "aath": 8.0, "entu": 8.0, "ettu": 8.0, "आठ": 8.0, "ಎಂಟು": 8.0, "எட்டு": 8.0,
    "nine": 9.0, "nau": 9.0, "ombattu": 9.0, "onbathu": 9.0, "नौ": 9.0, "ಒಂಬತ್ತು": 9.0, "ஒன்பது": 9.0,
    "ten": 10.0, "das": 10.0, "hattu": 10.0, "patthu": 10.0, "दस": 10.0, "ಹತ್ತು": 10.0, "பத்து": 10.0,
    "fifteen": 15.0, "pandrah": 15.0, "पंद्रह": 15.0, "ಹದಿನೈದು": 15.0, "பதினைந்து": 15.0,
    "twenty": 20.0, "bees": 20.0, "ippattu": 20.0, "irubathu": 20.0, "बीस": 20.0, "ಇಪ್ಪತ್ತು": 20.0, "இருபது": 20.0,
    "twentyfive": 25.0, "pachis": 25.0, "pachchis": 25.0, "पच्चीस": 25.0, "ಇಪ್ಪತ್ತೈದು": 25.0, "இருபத்தைந்து": 25.0,
    "thirty": 30.0, "tees": 30.0, "muvattu": 30.0, "muppathu": 30.0, "तीस": 30.0, "ಮೂವತ್ತು": 30.0, "முப்பது": 30.0,
    "forty": 40.0, "chalis": 40.0, "nalavattu": 40.0, "narpathu": 40.0, "चालीस": 40.0, "ನಲವತ್ತು": 40.0, "நாற்பது": 40.0,
    "fifty": 50.0, "pachas": 50.0, "aivattu": 50.0, "aimbathu": 50.0, "पचास": 50.0, "ಐವತ್ತು": 50.0, "ஐம்பது": 50.0,
    "hundred": 100.0, "sau": 100.0, "nooru": 100.0, "सौ": 100.0, "ನೂರು": 100.0, "நூறு": 100.0,
}

# Unit keywords across English, Hindi, Kannada, Tamil
UNIT_ALIASES: Dict[str, str] = {
    "kg": "kg", "kgs": "kg", "kilo": "kg", "kilos": "kg", "kilogram": "kg", "kilograms": "kg",
    "केजी": "kg", "किलो": "kg", "किलोग्राम": "kg",
    "ಕೆಜಿ": "kg", "ಕಿಲೋ": "kg", "ಕಿಲೋಗ್ರಾಂ": "kg",
    "கிலோ": "kg", "கேஜி": "kg", "கிலோகிராம்": "kg",
    "litre": "litre", "litres": "litre", "liter": "litre", "liters": "litre", "ltr": "litre", "l": "litre",
    "लीटर": "litre", "लिटर": "litre", "ಲೀಟರ್": "litre", "லிட்டர்": "litre",
    "piece": "piece", "pieces": "piece", "pc": "piece", "pcs": "piece",
    "bundle": "piece", "packet": "piece", "pack": "piece", "nag": "piece", "katta": "piece",
    "पीस": "piece", "गड्डी": "piece", "पैकेट": "piece",
    "ಪೀಸ್": "piece", "ಕಟ್ಟು": "piece", "பீஸ்": "piece", "கட்டு": "piece",
}

PRICE_KEYWORDS = {
    "aaj", "today", "ivattu", "innikku", "indru", "inru",
    "rupee", "rupees", "rs", "inr", "rupaye", "rupaya", "rupayi", "rooba", "rubai",
    "rate", "price", "bhav", "daam", "bele", "vilai",
    "रुपये", "रुपए", "रुपया", "आज", "भाव", "दाम", "रेट", "करो",
    "ರೂಪಾಯಿ", "ಇವತ್ತು", "ಬೆಲೆ", "ದರ", "ಮಾಡಿ",
    "ரூபாய்", "ரூபா", "இன்று", "இன்னிக்கு", "விலை", "ஆக்குங்க",
}

ORDER_KEYWORDS = {
    "bhejo", "bhejna", "chahiye", "dedo", "de", "do", "order", "send", "deliver",
    "kalsi", "kalisi", "kodu", "beku", "anuppunga", "anupunga", "upunga", "anuppu",
    "venum", "kudunga", "kodunga",
    "भेजो", "भेजना", "चाहिए", "देदो", "दीजिए", "ऑर्डर",
    "ಕಳಿಸಿ", "ಕೊಡಿ", "ಬೇಕು", "ಆರ್ಡರ್",
    "அனுப்புங்க", "அனுப்பு", "வேண்டும்", "வேணும்", "கொடுங்க", "ஆர்டர்",
}

SUMMARY_PHRASES = (
    "kitne order", "kitna sale", "kitni sale", "aaj ka hisab", "hisab",
    "daily summary", "summary", "total sales", "today orders", "today summary",
    "eshtu order", "ivattu eshtu", "evlo order", "evlo sale", "innikku evlo", "report",
    "कितने ऑर्डर", "आज का हिसाब", "आज की बिक्री", "हिसाब",
    "ಎಷ್ಟು ಆರ್ಡರ್", "ಇವತ್ತಿನ ವ್ಯಾಪಾರ", "ಇವತ್ತು ಎಷ್ಟು",
    "எத்தனை ஆர்டர்", "இன்னிக்கு எவ்வளவு", "இன்று எவ்வளவு", "விற்பனை",
)

STOPWORDS = (
    PRICE_KEYWORDS
    | ORDER_KEYWORDS
    | set(UNIT_ALIASES.keys())
    | {
        "ka", "ke", "ki", "ko", "se", "mein", "me", "hai", "hain", "aur", "and",
        "mattu", "matrum", "for", "please", "pls", "ji", "bhaiya", "anna", "akka",
        "liya", "liye", "ge", "ku", "la", "per", "prati", "rs.", "₹",
        "is", "are", "was", "were", "am", "a", "an", "the", "at", "of", "in", "on",
        "to", "by", "each", "only", "cost", "costs", "costing", "sell", "selling",
        "sold", "now", "prices", "rates", "ho", "gaya", "gayi", "hoga", "from",
        "with", "about", "around",
        "का", "के", "की", "को", "से", "में", "है", "हैं", "और", "तथा", "लिए", "प्रति",
        "ಮತ್ತು", "ಹಾಗೂ", "ಗೆ", "ನ", "ಲ್ಲಿ", "ಇದೆ",
        "மற்றும்", "க்கு", "உள்ள", "ஆகும்",
    }
)

NATIVE_PRODUCT_NAMES: Dict[str, Dict[str, str]] = {
    "tomato": {"hi": "टमाटर", "kn": "ಟೊಮೇಟೊ", "ta": "தக்காளி"},
    "potato": {"hi": "आलू", "kn": "ಆಲೂಗಡ್ಡೆ", "ta": "உருளைக்கிழங்கு"},
    "onion": {"hi": "प्याज", "kn": "ಈರುಳ್ಳಿ", "ta": "வெங்காயம்"},
    "milk": {"hi": "दूध", "kn": "ಹಾಲು", "ta": "பால்"},
    "rice": {"hi": "चावल", "kn": "ಅಕ್ಕಿ", "ta": "அரிசி"},
    "toor dal": {"hi": "तूर दाल", "kn": "ತೊಗರಿ ಬೇಳೆ", "ta": "துவரம் பருப்பு"},
    "sugar": {"hi": "चीनी", "kn": "ಸಕ್ಕರೆ", "ta": "சர்க்கரை"},
    "coriander": {"hi": "धनिया", "kn": "ಕೊತ್ತಂಬರಿ", "ta": "கொத்தமல்லி"},
}

NATIVE_DIGIT_TRANS = str.maketrans("०१२३४५६७८९೦೧೨೩೪೫೬೭೮೯௦௧௨௩௪௫௬௭௮௯", "012345678901234567890123456789")


def _format_num(val: float) -> str:
    return str(int(val)) if float(val).is_integer() else f"{val:.2f}".rstrip("0").rstrip(".")


def _normalize_text(text: str) -> str:
    cleaned = re.sub(r"\bRs\.", " rs ", text, flags=re.IGNORECASE)
    cleaned = cleaned.translate(NATIVE_DIGIT_TRANS).replace("₹", " rs ").replace("/", " ")
    # Separate attached digits and words e.g., "30rs" or "2kg" or "30रुपये"
    cleaned = re.sub(r"(\d+(?:\.\d+)?)([A-Za-z\u0900-\u0D7F]+)", r"\1 \2", cleaned)
    cleaned = re.sub(r"([A-Za-z\u0900-\u0D7F]+)(\d+(?:\.\d+)?)", r"\1 \2", cleaned)
    return " ".join(cleaned.split())


def _split_clauses(text: str) -> List[str]:
    # Split on commas, semicolons, sentence periods (preserving decimals like 35.5), danda, newlines, or conjunctions
    # Note: Whisper frequently transcribes Hindi "aur" ("and") as "or".
    parts = re.split(
        r"[,;\n।?!]+|\.(?!\d)|\b(?:aur|or|and|mattu|matrum|plus)\b|(?:और|तथा|एवं|ಮತ್ತು|ಹಾಗೂ|மற்றும்)",
        text,
        flags=re.IGNORECASE,
    )
    return [p.strip(" .!?।") for p in parts if p.strip(" .!?।")]


# Built-in supplemental regional aliases merged non-destructively at runtime
# (Phonetic variations like "tamater" / "aaloo" are intentionally resolved by Tier 2/3 matchers)
BUILTIN_PRODUCT_ALIASES: Dict[str, List[str]] = {
    "tomato": [
        "tomatoes", "tamatar", "tamataro", "thakkali", "takkali", "thakali",
        "टमाटर", "ಟೊಮೇಟೊ", "ಟೊಮೆಟೊ", "ತಕ್ಕಾಳಿ", "தக்காளி",
    ],
    "potato": [
        "potatoes", "aloo", "alu", "aalu", "batata", "urulaikizhangu", "urulai kilangu",
        "urulaikilangu", "urulai", "alugadde", "aloogadde",
        "आलू", "ಆಲೂಗಡ್ಡೆ", "ಆಲೂ", "உருளைக்கிழங்கு", "உருளை",
    ],
    "onion": [
        "onions", "pyaz", "pyaaz", "piyaz", "piyaaz", "kanda", "vengayam", "vengaayam",
        "eerulli", "irulli", "erulli", "प्याज", "प्याज़", "ಈರುಳ್ಳಿ", "வெங்காயம்",
    ],
    "milk": ["doodh", "dudh", "paal", "pal", "haalu", "halu", "दूध", "ಹಾಲು", "பால்"],
    "rice": ["chawal", "chaval", "arisi", "akki", "चावल", "ಅಕ್ಕಿ", "அரிசி"],
    "toor dal": [
        "toor dal", "tuvar dal", "dal", "daal", "arhar", "paruppu", "togari bele",
        "bele", "तूर दाल", "दाल", "ತೊಗರಿ ಬೇಳೆ", "ಬೇಳೆ", "துவரம் பருப்பு", "பருப்பு",
    ],
    "sugar": [
        "cheeni", "chini", "shakkar", "sakkare", "sakkarai", "चीनी", "शक्कर",
        "ಸಕ್ಕರೆ", "சர்க்கரை",
    ],
    "coriander": [
        "dhaniya", "dhania", "kothamalli", "kothambari", "kothimbir",
        "धनिया", "ಕೊತ್ತಂಬರಿ", "கொத்தமல்லி",
    ],
}


def _phonetic_key(text: str) -> str:
    """Normalize common Indian-English phonetic spelling variations for Latin words."""
    s = text.lower().strip()
    s = re.sub(r"[^a-z]", "", s)
    if not s:
        return ""
    replacements = (
        ("aa", "a"),
        ("ee", "i"),
        ("oo", "u"),
        ("ou", "u"),
        ("ph", "f"),
        ("bh", "b"),
        ("dh", "d"),
        ("gh", "g"),
        ("kh", "k"),
        ("th", "t"),
        ("sh", "s"),
        ("zh", "l"),
        ("v", "w"),
    )
    for src, dst in replacements:
        s = s.replace(src, dst)
    # Collapse repeated consecutive letters (takkali -> takali, tomatto -> tomato)
    s = re.sub(r"(.)\1+", r"\1", s)
    return s


def _build_alias_index(products: List[Product]) -> List[Tuple[str, Product]]:
    pairs: List[Tuple[str, Product]] = []
    for prod in products:
        aliases = [prod.name.lower()]
        if prod.local_names:
            aliases.extend(
                [a.strip().lower() for a in prod.local_names.split(",") if a.strip()]
            )
        extra = BUILTIN_PRODUCT_ALIASES.get(prod.name.lower(), [])
        aliases.extend(extra)
        for alias in set(aliases):
            pairs.append((alias, prod))
    # Sort longest alias first so "toor dal" matches before "dal"
    pairs.sort(key=lambda item: len(item[0]), reverse=True)
    return pairs


def _match_product_with_confidence(
    clause: str, alias_index: List[Tuple[str, Product]]
) -> Tuple[Optional[Product], Optional[str], float, str]:
    """Match a clause against catalog aliases using exact, phonetic, and fuzzy tiers.

    Returns (product, matched_alias, confidence, match_type):
    - match_type in {"exact", "phonetic", "fuzzy", "uncertain", "none"}
    """
    lower_clause = clause.lower()

    # Tier 1: Exact alias match
    for alias, prod in alias_index:
        if alias.isascii():
            pattern = rf"(?<!\w){re.escape(alias)}(?!\w)"
            if re.search(pattern, lower_clause):
                return prod, alias, 1.0, "exact"
        else:
            if alias in lower_clause:
                return prod, alias, 1.0, "exact"

    # Extract candidate tokens/phrases (excluding numbers, units, and stopwords)
    candidate_phrase = _extract_candidate_product_phrase(clause).lower()
    if not candidate_phrase:
        return None, None, 0.0, "none"

    candidate_tokens = [t for t in candidate_phrase.split() if len(t) >= 3]
    candidates_to_check = [candidate_phrase] + candidate_tokens

    # Tier 2: Phonetic normalization match (for ASCII / romanized Indian terms)
    for cand in candidates_to_check:
        cand_ph = _phonetic_key(cand)
        if len(cand_ph) < 3:
            continue
        for alias, prod in alias_index:
            if not alias.isascii():
                continue
            alias_ph = _phonetic_key(alias)
            if alias_ph and cand_ph == alias_ph:
                return prod, alias, 0.92, "phonetic"

    # Tier 3: Fuzzy SequenceMatcher (auto-accept only high confidence with matching initial)
    best_prod: Optional[Product] = None
    best_alias: Optional[str] = None
    best_score = 0.0
    best_cand = ""

    for cand in candidates_to_check:
        if len(cand) < 4:
            continue
        for alias, prod in alias_index:
            if len(alias) < 4:
                continue
            ratio = SequenceMatcher(None, cand, alias).ratio()
            # Also compare phonetic keys for romanized words
            if cand.isascii() and alias.isascii():
                ph_ratio = SequenceMatcher(
                    None, _phonetic_key(cand), _phonetic_key(alias)
                ).ratio()
                ratio = max(ratio, ph_ratio * 0.96)
            if ratio > best_score:
                best_score = ratio
                best_prod = prod
                best_alias = alias
                best_cand = cand

    if best_prod is not None and best_score >= 0.85 and (
        best_cand[0] == (best_alias or "")[0] or best_score >= 0.90
    ):
        return best_prod, best_alias, round(best_score, 2), "fuzzy"

    if best_prod is not None and best_score >= 0.72:
        return best_prod, best_alias, round(best_score, 2), "uncertain"

    return None, None, 0.0, "none"


def _extract_unit(clause: str) -> Optional[str]:
    tokens = re.findall(r"[\w\u0900-\u0D7F]+", clause.lower())
    for tok in tokens:
        if tok in UNIT_ALIASES:
            return UNIT_ALIASES[tok]
    return None


def _extract_number(clause: str) -> Optional[float]:
    # Prefer numeric digits first
    digit_match = re.search(r"\b(\d+(?:\.\d+)?)\b", clause)
    if digit_match:
        return float(digit_match.group(1))
    tokens = re.findall(r"[\w\u0900-\u0D7F]+", clause.lower())
    for tok in tokens:
        if tok in NUMBER_WORDS:
            return NUMBER_WORDS[tok]
    return None


def _extract_price_value(clause: str) -> Optional[float]:
    """Extract monetary price from a clause, preferring currency-adjacent numbers."""
    currency_pattern = (
        r"(?:rupee|rupees|rs\.?|inr|rupaye|rupaya|rupayi|rooba|rubai|"
        r"रुपये|रुपए|रुपया|ರೂಪಾಯಿ|ರூಪಾಯಿ|ரூபாய்|ரூபா)"
    )
    after_num = re.search(
        rf"\b(\d+(?:\.\d+)?)\s*{currency_pattern}",
        clause,
        flags=re.IGNORECASE,
    )
    if after_num:
        return float(after_num.group(1))

    before_num = re.search(
        rf"(?:₹|{currency_pattern})\s*(\d+(?:\.\d+)?)\b",
        clause,
        flags=re.IGNORECASE,
    )
    if before_num:
        return float(before_num.group(1))

    return _extract_number(clause)


def _is_item_token(tok: str) -> bool:
    low = tok.lower()
    if re.fullmatch(r"\d+(?:\.\d+)?", low):
        return False
    return low not in STOPWORDS and low not in NUMBER_WORDS


def _split_multi_price_clause(clause: str) -> List[str]:
    """Split run-on clauses containing multiple item-price pairs without commas."""
    matches = list(re.finditer(r"[\w\u0900-\u0D7F]+(?:\.\d+)?", clause))
    if len(matches) < 4:
        return [clause]

    tokens = [m.group(0) for m in matches]
    num_indices = [
        idx
        for idx, tok in enumerate(tokens)
        if re.fullmatch(r"\d+(?:\.\d+)?", tok) or tok.lower() in NUMBER_WORDS
    ]
    if len(num_indices) < 2:
        return [clause]

    # Count distinct contiguous non-stopword spans (products/candidates)
    item_spans = 0
    in_span = False
    for tok in tokens:
        if _is_item_token(tok):
            if not in_span:
                item_spans += 1
                in_span = True
        else:
            in_span = False

    if item_spans < 2:
        return [clause]

    has_item_before_first_num = any(_is_item_token(tokens[i]) for i in range(0, num_indices[0]))
    cut_char_positions: List[int] = []

    for k in range(len(num_indices) - 1):
        left_num = num_indices[k]
        right_num = num_indices[k + 1]
        between_items = [i for i in range(left_num + 1, right_num) if _is_item_token(tokens[i])]
        if not between_items:
            continue
        if has_item_before_first_num:
            # Word order: "<item1> <price1> <item2> <price2>" -> cut before item2
            cut_char_positions.append(matches[between_items[0]].start())
        else:
            # Word order: "<price1> <item1> <price2> <item2>" -> cut before price2
            cut_char_positions.append(matches[right_num].start())

    if not cut_char_positions:
        return [clause]

    parts: List[str] = []
    prev = 0
    for pos in cut_char_positions:
        chunk = clause[prev:pos].strip(" ,.;!?।")
        if chunk:
            parts.append(chunk)
        prev = pos
    tail = clause[prev:].strip(" ,.;!?।")
    if tail:
        parts.append(tail)
    return parts or [clause]


def _prepare_price_clauses(
    clauses: List[str], alias_index: List[Tuple[str, Product]]
) -> List[str]:
    """Split run-on multi-price phrases and merge comma-separated item/price pairs."""
    expanded: List[str] = []
    for clause in clauses:
        expanded.extend(_split_multi_price_clause(clause))

    def _classify(text: str) -> Tuple[bool, bool]:
        prod, _, _, mtype = _match_product_with_confidence(text, alias_index)
        cand = _extract_candidate_product_phrase(text)
        has_item = (prod is not None and mtype != "none") or bool(cand)
        has_price = _extract_price_value(text) is not None
        return has_item, has_price

    merged: List[str] = []
    i = 0
    while i < len(expanded):
        curr = expanded[i]
        curr_item, curr_price = _classify(curr)
        if i + 1 < len(expanded):
            nxt = expanded[i + 1]
            nxt_item, nxt_price = _classify(nxt)
            if (curr_item and not curr_price and nxt_price and not nxt_item) or (
                curr_price and not curr_item and nxt_item and not nxt_price
            ):
                merged.append(f"{curr} {nxt}".strip())
                i += 2
                continue
        merged.append(curr)
        i += 1
    return merged


def _extract_candidate_product_phrase(clause: str) -> str:
    tokens = re.findall(r"[\w\u0900-\u0D7F]+", clause)
    kept: List[str] = []
    for tok in tokens:
        low = tok.lower()
        if re.fullmatch(r"\d+(?:\.\d+)?", low):
            continue
        if low in STOPWORDS or low in NUMBER_WORDS:
            continue
        kept.append(tok)
    return " ".join(kept).strip()


def _detect_customer_name(
    transcript: str, customers: List[Customer], explicit_name: Optional[str]
) -> str:
    if explicit_name and explicit_name.strip():
        return explicit_name.strip()

    lower_t = transcript.lower()
    for cust in customers:
        first_name = cust.name.split()[0].lower()
        if re.search(rf"(?<!\w){re.escape(cust.name.lower())}(?!\w)", lower_t) or (
            len(first_name) >= 3
            and re.search(rf"(?<!\w){re.escape(first_name)}(?!\w)", lower_t)
        ):
            return cust.name

    # Pattern like "Ramesh: 2 kilo tamatar" or "रमेश: 2 किलो टमाटर"
    colon_match = re.match(
        r"^\s*([A-Za-z\u0900-\u0D7F][A-Za-z\u0900-\u0D7F\s]{1,25}):\s*(.+)$",
        transcript,
    )
    if colon_match:
        return colon_match.group(1).strip().title()

    liye_match = re.search(
        r"([A-Za-z\u0900-\u0D7F]{2,20})\s+(?:ke liye|ki|ko|ge|kaga|के लिए|ಗೆ|க்காக)\b",
        transcript,
        re.IGNORECASE,
    )
    if liye_match:
        candidate = liye_match.group(1).strip()
        if candidate.lower() not in STOPWORDS:
            return candidate.title()

    return "Walk-in Customer"


def _strip_customer_prefix(transcript: str) -> str:
    colon_match = re.match(
        r"^\s*[A-Za-z\u0900-\u0D7F][A-Za-z\u0900-\u0D7F\s]{1,25}:\s*(.+)$",
        transcript,
    )
    if colon_match:
        return colon_match.group(1).strip()
    return re.sub(
        r"[A-Za-z\u0900-\u0D7F]{2,20}\s+(?:ke liye|kaga|के लिए|க்காக)",
        "",
        transcript,
        flags=re.IGNORECASE,
    ).strip()


class VoiceCommandParser:
    """Deterministic multilingual parser for shopkeeper and customer voice commands."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def parse(self, request: VoiceProcessRequest) -> VoiceProcessResponse:
        adapter = get_speech_adapter(request.audio_source)
        normalized = adapter.transcribe_or_normalize(request.transcript, request.language)
        lower_norm = normalized.lower()

        # Resolve active pending conversational context (explicit or session-cached).
        # An explicit role ("shopkeeper"/"customer") with pending_context=None starts a fresh command.
        active_pending = request.pending_context
        if active_pending is None and request.session_id:
            if request.role != "auto":
                self._clear_session(request.session_id)
            else:
                active_pending = _VOICE_SESSION_STORE.get(request.session_id)

        if active_pending is not None:
            contextual_response = self._handle_pending_context_turn(
                request=request,
                normalized=normalized,
                lower_norm=lower_norm,
                engine_name=adapter.engine_name,
                pending=active_pending,
            )
            if contextual_response is not None:
                return contextual_response

        # 1. Check daily summary intent first
        if any(phrase in lower_norm for phrase in SUMMARY_PHRASES):
            stats = compute_dashboard_stats(self.db)
            reply = self._localized_summary_reply(request.language, stats)
            return VoiceProcessResponse(
                intent="daily_summary",
                language=request.language,
                transcript=request.transcript,
                normalized_transcript=normalized,
                speech_engine=adapter.engine_name,
                confirmation_prompt=stats.daily_summary_text,
                voice_reply=reply,
                tts_text=reply,
                requires_confirmation=False,
                needs_clarification=False,
                mark_for_review=False,
                summary_stats=stats.model_dump(),
                conversation_state="completed",
                pending_context=active_pending,
            )

        products: List[Product] = self.db.query(Product).all()
        customers: List[Customer] = self.db.query(Customer).all()
        alias_index = _build_alias_index(products)

        customer_name = _detect_customer_name(
            request.transcript, customers, request.customer_name
        )
        command_body = _strip_customer_prefix(normalized)
        clauses = _split_clauses(_normalize_text(command_body))

        intent = self._detect_intent(
            lower_norm=lower_norm, clauses=clauses, role=request.role
        )

        if intent == "price_update":
            return self._handle_price_update(
                request=request,
                normalized=normalized,
                engine_name=adapter.engine_name,
                clauses=clauses,
                alias_index=alias_index,
            )

        if intent == "place_order":
            return self._handle_order(
                request=request,
                normalized=normalized,
                engine_name=adapter.engine_name,
                clauses=clauses,
                alias_index=alias_index,
                customer_name=customer_name,
            )

        return VoiceProcessResponse(
            intent="unknown",
            language=request.language,
            transcript=request.transcript,
            normalized_transcript=normalized,
            speech_engine=adapter.engine_name,
            ambiguous_items=[
                AmbiguousItem(
                    spoken_text=request.transcript,
                    reason="Could not determine whether this is a price update, order, or daily summary.",
                    missing_field="product",
                )
            ],
            confirmation_prompt=self._localized_clarification_prompt(request.language),
            voice_reply=self._localized_clarification_prompt(request.language),
            requires_confirmation=False,
            needs_clarification=True,
            mark_for_review=request.clarification_attempt >= 1,
            customer_name=customer_name,
        )

    def _detect_intent(
        self, lower_norm: str, clauses: List[str], role: str
    ) -> str:
        if role == "shopkeeper":
            return "price_update"
        if role == "customer":
            return "place_order"

        tokens = set(re.findall(r"[\w\u0900-\u0D7F]+", lower_norm))
        price_score = len(tokens & PRICE_KEYWORDS)
        order_score = len(tokens & ORDER_KEYWORDS)

        # Heuristic: "<number> <unit>" signals an order; currency words signal price update
        unit_pattern = (
            r"(?:\d+(?:\.\d+)?|\b(?:ek|do|teen|char|paanch|aadha|ondu|eradu|onnu|rendu)\b|"
            r"(?:एक|दो|तीन|चार|पांच|आधा|ಒಂದು|ಎರಡು|ಮೂರು|ಅರ್ಧ|ஒன்று|இரண்டு|ரெண்டு|அரை))\s*"
            r"(?:kg|kilo|kilos|kilogram|litre|liter|ltr|piece|pcs|packet|"
            r"किलो|केजी|लीटर|पीस|ಕೆಜಿ|ಕಿಲೋ|ಲೀಟರ್|ಪೀಸ್|கிலோ|கேஜி|லிட்டர்|பீஸ்)"
        )
        currency_pattern = (
            r"(?:rupee|rupees|rs|inr|rupaye|rupayi|rooba|rubai|"
            r"रुपये|रुपए|रुपया|ರೂಪಾಯಿ|ரூபாய்|ரூபா)"
        )
        for clause in clauses:
            c_low = clause.lower()
            if re.search(unit_pattern, c_low) and not re.search(currency_pattern, c_low):
                order_score += 2
            if re.search(currency_pattern, c_low):
                price_score += 2

        if price_score > order_score:
            return "price_update"
        if order_score > 0:
            return "place_order"

        # Default fallback: if clauses look like "<item> <number>" without order verbs, treat as price update
        if (clauses and any(
            re.search(r"[A-Za-z\u0900-\u0D7F]+\s+\d+", c) for c in clauses
        )) or re.search(r"[A-Za-z\u0900-\u0D7F]+[\s,]+\d+", lower_norm):
            return "price_update"

        return "unknown"

    def _handle_price_update(
        self,
        request: VoiceProcessRequest,
        normalized: str,
        engine_name: str,
        clauses: List[str],
        alias_index: List[Tuple[str, Product]],
    ) -> VoiceProcessResponse:
        extracted: List[ExtractedPriceItem] = []
        ambiguous: List[AmbiguousItem] = []
        prepared_clauses = _prepare_price_clauses(clauses, alias_index)

        for clause in prepared_clauses:
            product, matched_alias, confidence, match_type = _match_product_with_confidence(
                clause, alias_index
            )
            price = _extract_price_value(clause)
            unit = _extract_unit(clause)

            if match_type == "uncertain" and product is not None:
                ambiguous.append(
                    AmbiguousItem(
                        spoken_text=clause,
                        reason=(
                            f"Uncertain match: did you mean '{product.name}' "
                            f"({int(confidence * 100)}% match)?"
                        ),
                        suggested_product=product.name,
                        suggested_product_id=product.id,
                        suggested_price=round(price, 2) if price is not None else None,
                        suggested_unit=unit or product.unit,
                        confidence=confidence,
                        missing_field="unknown_item",
                    )
                )
                continue

            if product is None:
                candidate = _extract_candidate_product_phrase(clause)
                if not candidate and price is None:
                    continue
                if candidate and price is not None:
                    ambiguous.append(
                        AmbiguousItem(
                            spoken_text=clause,
                            reason=(
                                f"'{candidate.title()}' is not in your catalog. "
                                f"Approve adding it as a new product at ₹{_format_num(price)}/{unit or 'kg'}?"
                            ),
                            suggested_product=candidate.title(),
                            suggested_price=round(price, 2),
                            suggested_unit=unit or "kg",
                            confidence=0.0,
                            missing_field="new_product_approval",
                        )
                    )
                else:
                    if not candidate and price is not None:
                        ambiguous.append(
                            AmbiguousItem(
                                spoken_text=clause,
                                reason=(
                                    f"Price ₹{_format_num(price)}/{unit or 'kg'} has no product name. "
                                    "Please specify which product this rate is for."
                                ),
                                suggested_price=round(price, 2),
                                suggested_unit=unit or "kg",
                                missing_field="product",
                            )
                        )
                    else:
                        ambiguous.append(
                            AmbiguousItem(
                                spoken_text=clause,
                                reason="Could not identify product or price clearly.",
                                missing_field="unknown_item" if not candidate else "price",
                            )
                        )
                continue

            if price is None:
                ambiguous.append(
                    AmbiguousItem(
                        spoken_text=clause,
                        reason=f"Price not found for {product.name}. Please confirm the rate.",
                        suggested_product=product.name,
                        suggested_product_id=product.id,
                        suggested_unit=unit or product.unit,
                        confidence=confidence,
                        missing_field="price",
                    )
                )
                continue

            extracted.append(
                ExtractedPriceItem(
                    product_id=product.id,
                    product_name=product.name,
                    spoken_name=(matched_alias or product.name).title(),
                    price=round(price, 2),
                    unit=unit or product.unit,
                    previous_price=product.price,
                    is_new_product=False,
                    confidence=confidence,
                    match_type=match_type,  # type: ignore[arg-type]
                )
            )

        needs_clarification = len(ambiguous) > 0
        mark_for_review = needs_clarification and request.clarification_attempt >= 1

        if extracted and not ambiguous:
            prompt = self._build_price_confirm_prompt(request.language, extracted)
            tts_text = self._build_native_price_tts(request.language, extracted)
            voice_reply = tts_text
            conv_state = "awaiting_confirmation"
            next_pending = VoicePendingContext(
                action_type="price_update",
                extracted_prices=extracted,
                ambiguous_items=[],
                raw_transcript=request.transcript,
            )
        elif ambiguous and any(
            a.missing_field == "new_product_approval" for a in ambiguous
        ):
            base_msg = "; ".join(a.reason for a in ambiguous)
            prompt = (
                f"{base_msg}"
                if not extracted
                else f"{self._build_price_confirm_prompt(request.language, extracted)} Also: {base_msg}"
            )
            tts_text = self._localized_new_product_tts(
                request.language, ambiguous[0].suggested_product or "", ambiguous[0].suggested_price
            )
            voice_reply = tts_text
            conv_state = "awaiting_clarification"
            next_pending = VoicePendingContext(
                action_type="approve_new_product",
                extracted_prices=extracted,
                ambiguous_items=ambiguous,
                raw_transcript=request.transcript,
            )
        elif extracted and ambiguous:
            base = self._build_price_confirm_prompt(request.language, extracted)
            prompt = f"{base} Please clarify unclear items before publishing."
            tts_text = self._localized_clarification_prompt(request.language)
            voice_reply = tts_text
            conv_state = "awaiting_clarification"
            next_pending = VoicePendingContext(
                action_type="clarify_uncertain_item",
                extracted_prices=extracted,
                ambiguous_items=ambiguous,
                raw_transcript=request.transcript,
            )
        elif ambiguous:
            reasons = "; ".join(a.reason for a in ambiguous)
            prompt = reasons
            tts_text = self._localized_uncertain_match_tts(
                request.language, ambiguous[0].suggested_product
            )
            voice_reply = tts_text
            conv_state = "awaiting_clarification"
            next_pending = VoicePendingContext(
                action_type="clarify_uncertain_item",
                extracted_prices=extracted,
                ambiguous_items=ambiguous,
                raw_transcript=request.transcript,
            )
        else:
            prompt = self._localized_clarification_prompt(request.language)
            tts_text = prompt
            voice_reply = prompt
            conv_state = "awaiting_clarification"
            next_pending = None

        if request.session_id and next_pending is not None:
            _VOICE_SESSION_STORE[request.session_id] = next_pending

        return VoiceProcessResponse(
            intent="price_update",
            language=request.language,
            transcript=request.transcript,
            normalized_transcript=normalized,
            speech_engine=engine_name,
            extracted_prices=extracted,
            ambiguous_items=ambiguous,
            confirmation_prompt=prompt,
            voice_reply=voice_reply,
            tts_text=tts_text,
            requires_confirmation=True,
            needs_clarification=needs_clarification,
            mark_for_review=mark_for_review,
            conversation_state=conv_state,  # type: ignore[arg-type]
            pending_context=next_pending,
        )

    def _handle_order(
        self,
        request: VoiceProcessRequest,
        normalized: str,
        engine_name: str,
        clauses: List[str],
        alias_index: List[Tuple[str, Product]],
        customer_name: str,
    ) -> VoiceProcessResponse:
        extracted: List[ExtractedOrderItem] = []
        ambiguous: List[AmbiguousItem] = []
        total = 0.0

        for clause in clauses:
            product, matched_alias, confidence, match_type = _match_product_with_confidence(
                clause, alias_index
            )
            qty = _extract_number(clause)
            unit = _extract_unit(clause)

            if match_type == "uncertain" and product is not None:
                ambiguous.append(
                    AmbiguousItem(
                        spoken_text=clause,
                        reason=(
                            f"Uncertain match: did you mean '{product.name}' "
                            f"({int(confidence * 100)}% match)?"
                        ),
                        suggested_product=product.name,
                        suggested_product_id=product.id,
                        suggested_quantity=qty,
                        suggested_unit=unit or product.unit,
                        confidence=confidence,
                        missing_field="unknown_item",
                    )
                )
                continue

            if product is None:
                candidate = _extract_candidate_product_phrase(clause)
                if not candidate and qty is None:
                    continue
                ambiguous.append(
                    AmbiguousItem(
                        spoken_text=clause,
                        reason=f"'{candidate or clause}' is not in your price list.",
                        suggested_product=candidate.title() if candidate else None,
                        suggested_quantity=qty,
                        suggested_unit=unit or "kg",
                        missing_field="unknown_item" if candidate else "product",
                    )
                )
                continue

            if qty is None or qty <= 0:
                ambiguous.append(
                    AmbiguousItem(
                        spoken_text=clause,
                        reason=f"Quantity for {product.name} was not specified.",
                        suggested_product=product.name,
                        suggested_product_id=product.id,
                        suggested_unit=unit or product.unit,
                        confidence=confidence,
                        missing_field="quantity",
                    )
                )
                continue

            item_unit = unit or product.unit
            subtotal = round(qty * product.price, 2)
            total += subtotal
            extracted.append(
                ExtractedOrderItem(
                    product_id=product.id,
                    product_name=product.name,
                    spoken_name=(matched_alias or product.name).title(),
                    quantity=qty,
                    unit=item_unit,
                    unit_price=product.price,
                    subtotal=subtotal,
                    is_available=product.is_active,
                    confidence=confidence,
                    match_type=match_type,  # type: ignore[arg-type]
                )
            )

        total = round(total, 2)
        needs_clarification = len(ambiguous) > 0
        mark_for_review = needs_clarification and request.clarification_attempt >= 1

        if extracted and not ambiguous:
            items_summary = ", ".join(
                f"{_format_num(i.quantity)} {i.unit} {i.product_name} (₹{_format_num(i.subtotal)})"
                for i in extracted
            )
            prompt = f"Order for {customer_name}: {items_summary}. Total = ₹{_format_num(total)}. Confirm order?"
            voice_reply = self._localized_order_reply(
                request.language, customer_name, total, needs_clarification=False
            )
            conv_state = "awaiting_confirmation"
            next_pending: Optional[VoicePendingContext] = VoicePendingContext(
                action_type="place_order",
                extracted_orders=extracted,
                ambiguous_items=[],
                customer_name=customer_name,
                raw_transcript=request.transcript,
            )
        elif needs_clarification and mark_for_review:
            prompt = (
                f"Unresolved items detected for {customer_name}. "
                "Marked for shopkeeper review so prices/quantities are not guessed."
            )
            voice_reply = self._localized_review_marked_reply(request.language)
            conv_state = "awaiting_clarification"
            next_pending = None
        elif needs_clarification:
            reasons = "; ".join(a.reason for a in ambiguous)
            prompt = (
                f"Clarification needed: {reasons} Please repeat unclear item(s) or "
                "save for shopkeeper review — incomplete orders cannot be confirmed as complete bills."
            )
            voice_reply = self._localized_uncertain_match_tts(
                request.language, ambiguous[0].suggested_product
            )
            conv_state = "awaiting_clarification"
            next_pending = VoicePendingContext(
                action_type="clarify_uncertain_item",
                extracted_orders=extracted,
                ambiguous_items=ambiguous,
                customer_name=customer_name,
                raw_transcript=request.transcript,
            )
        else:
            prompt = self._localized_clarification_prompt(request.language)
            voice_reply = prompt
            conv_state = "awaiting_clarification"
            next_pending = None

        if request.session_id and next_pending is not None:
            _VOICE_SESSION_STORE[request.session_id] = next_pending

        return VoiceProcessResponse(
            intent="place_order",
            language=request.language,
            transcript=request.transcript,
            normalized_transcript=normalized,
            speech_engine=engine_name,
            extracted_orders=extracted,
            ambiguous_items=ambiguous,
            calculated_total=total,
            confirmation_prompt=prompt,
            voice_reply=voice_reply,
            tts_text=voice_reply,
            requires_confirmation=True,
            needs_clarification=needs_clarification,
            mark_for_review=mark_for_review,
            customer_name=customer_name,
            conversation_state=conv_state,  # type: ignore[arg-type]
            pending_context=next_pending,
        )

    def _clear_session(self, session_id: Optional[str]) -> None:
        if session_id and session_id in _VOICE_SESSION_STORE:
            del _VOICE_SESSION_STORE[session_id]

    def _is_confirm_utterance(self, lower_norm: str) -> bool:
        if any(phrase in lower_norm for phrase in CONFIRM_PHRASES):
            return True
        tokens = set(re.findall(r"[\w\u0900-\u0D7F]+", lower_norm))
        has_number = bool(re.search(r"\d+", lower_norm))
        return bool(tokens & CONFIRM_TOKENS) and not has_number and not (tokens & CANCEL_TOKENS)

    def _is_cancel_utterance(self, lower_norm: str) -> bool:
        if any(phrase in lower_norm for phrase in CANCEL_PHRASES):
            return True
        tokens = set(re.findall(r"[\w\u0900-\u0D7F]+", lower_norm))
        return bool(tokens & CANCEL_TOKENS)

    def _handle_pending_context_turn(
        self,
        request: VoiceProcessRequest,
        normalized: str,
        lower_norm: str,
        engine_name: str,
        pending: VoicePendingContext,
    ) -> Optional[VoiceProcessResponse]:
        # Let daily summary queries pass through without losing context
        if any(phrase in lower_norm for phrase in SUMMARY_PHRASES):
            return None

        # 1. Voice cancellation
        if self._is_cancel_utterance(lower_norm):
            self._clear_session(request.session_id)
            cancel_msg = self._localized_cancel_reply(request.language)
            return VoiceProcessResponse(
                intent="voice_cancelled",
                language=request.language,
                transcript=request.transcript,
                normalized_transcript=normalized,
                speech_engine=engine_name,
                confirmation_prompt=cancel_msg,
                voice_reply=cancel_msg,
                tts_text=cancel_msg,
                requires_confirmation=False,
                needs_clarification=False,
                conversation_state="cancelled",
                pending_context=None,
                executed_action="cancelled",
                customer_name=pending.customer_name,
            )

        # 2. Voice confirmation
        if self._is_confirm_utterance(lower_norm):
            if pending.action_type == "price_update" and pending.extracted_prices:
                updated_products, broadcast_log = execute_price_confirmation(
                    db=self.db,
                    items=[
                        PriceConfirmItem(
                            product_id=p.product_id,
                            product_name=p.product_name,
                            price=p.price,
                            unit=p.unit,
                            spoken_name=p.spoken_name,
                        )
                        for p in pending.extracted_prices
                    ],
                    language=request.language,
                    broadcast_to_customers=True,
                )
                self._clear_session(request.session_id)
                reply = self._localized_price_updated_reply(request.language)
                return VoiceProcessResponse(
                    intent="voice_confirmed",
                    language=request.language,
                    transcript=request.transcript,
                    normalized_transcript=normalized,
                    speech_engine=engine_name,
                    extracted_prices=pending.extracted_prices,
                    confirmation_prompt=reply,
                    voice_reply=reply,
                    tts_text=reply,
                    requires_confirmation=False,
                    needs_clarification=False,
                    conversation_state="completed",
                    pending_context=None,
                    executed_action="prices_updated",
                    action_result={
                        "updated_count": len(updated_products),
                        "updated_products": [
                            {"id": p.id, "name": p.name, "price": p.price, "unit": p.unit}
                            for p in updated_products
                        ],
                        "broadcast_log": (
                            {
                                "id": broadcast_log.id,
                                "message": broadcast_log.message,
                                "language": broadcast_log.language,
                                "recipient_count": broadcast_log.recipient_count,
                                "recipients_summary": broadcast_log.recipients_summary,
                                "created_at": broadcast_log.created_at.isoformat(),
                            }
                            if broadcast_log
                            else None
                        ),
                    },
                )

            if pending.action_type == "place_order" and pending.extracted_orders:
                order = execute_order_creation(
                    db=self.db,
                    payload=OrderCreate(
                        customer_name=pending.customer_name or "Walk-in Customer",
                        raw_transcript=pending.raw_transcript or request.transcript,
                        status="confirmed",
                        items=[
                            OrderItemCreate(
                                product_id=i.product_id,
                                product_name=i.product_name,
                                quantity=i.quantity,
                                unit=i.unit,
                                unit_price=i.unit_price,
                            )
                            for i in pending.extracted_orders
                        ],
                    ),
                )
                self._clear_session(request.session_id)
                reply = self._localized_order_confirmed_reply(
                    request.language, order.customer_name, order.total_amount
                )
                return VoiceProcessResponse(
                    intent="voice_confirmed",
                    language=request.language,
                    transcript=request.transcript,
                    normalized_transcript=normalized,
                    speech_engine=engine_name,
                    extracted_orders=pending.extracted_orders,
                    calculated_total=order.total_amount,
                    confirmation_prompt=reply,
                    voice_reply=reply,
                    tts_text=reply,
                    requires_confirmation=False,
                    needs_clarification=False,
                    customer_name=order.customer_name,
                    conversation_state="completed",
                    pending_context=None,
                    executed_action="order_confirmed",
                    action_result={"order_id": order.id, "total_amount": order.total_amount},
                )

            if pending.action_type in ("approve_new_product", "clarify_uncertain_item"):
                return self._promote_ambiguous_confirmation(
                    request=request,
                    normalized=normalized,
                    engine_name=engine_name,
                    pending=pending,
                )

        # 3. Inline correction (e.g., "Aloo ka rate 28 karo", "Urulai vilai 28 aakkunga")
        # Guard: if the user actually spoke a fresh customer order (e.g., "2 kilo thakkali anuppunga"),
        # do not misinterpret quantities as price corrections.
        tokens_set = set(re.findall(r"[\w\u0900-\u0D7F]+", lower_norm))
        has_order_verb = bool(tokens_set & ORDER_KEYWORDS)
        has_price_hint = bool(tokens_set & PRICE_KEYWORDS)
        if pending.action_type == "price_update" and not (has_order_verb and not has_price_hint):
            products: List[Product] = self.db.query(Product).all()
            alias_index = _build_alias_index(products)
            clauses = _prepare_price_clauses(
                _split_clauses(_normalize_text(normalized)), alias_index
            )
            updated_list = list(pending.extracted_prices)
            applied_any = False

            for clause in clauses:
                prod, matched_alias, confidence, match_type = _match_product_with_confidence(
                    clause, alias_index
                )
                new_price = _extract_price_value(clause)
                new_unit = _extract_unit(clause)
                if prod is not None and match_type != "uncertain" and new_price is not None:
                    applied_any = True
                    found_idx = next(
                        (
                            idx
                            for idx, existing in enumerate(updated_list)
                            if existing.product_name.lower() == prod.name.lower()
                        ),
                        None,
                    )
                    item_obj = ExtractedPriceItem(
                        product_id=prod.id,
                        product_name=prod.name,
                        spoken_name=(matched_alias or prod.name).title(),
                        price=round(new_price, 2),
                        unit=new_unit or prod.unit,
                        previous_price=prod.price,
                        is_new_product=False,
                        confidence=confidence,
                        match_type=match_type,  # type: ignore[arg-type]
                    )
                    if found_idx is not None:
                        updated_list[found_idx] = item_obj
                    else:
                        updated_list.append(item_obj)

            if applied_any:
                next_pending = VoicePendingContext(
                    action_type="price_update",
                    extracted_prices=updated_list,
                    ambiguous_items=[],
                    raw_transcript=f"{pending.raw_transcript} | {request.transcript}",
                )
                if request.session_id:
                    _VOICE_SESSION_STORE[request.session_id] = next_pending
                prompt = self._build_price_confirm_prompt(request.language, updated_list)
                tts_text = self._build_native_price_tts(request.language, updated_list)
                return VoiceProcessResponse(
                    intent="price_update",
                    language=request.language,
                    transcript=request.transcript,
                    normalized_transcript=normalized,
                    speech_engine=engine_name,
                    extracted_prices=updated_list,
                    confirmation_prompt=prompt,
                    voice_reply=tts_text,
                    tts_text=tts_text,
                    requires_confirmation=True,
                    needs_clarification=False,
                    conversation_state="awaiting_confirmation",
                    pending_context=next_pending,
                )

        is_order_clarification = (
            pending.action_type == "clarify_uncertain_item"
            and (
                bool(pending.extracted_orders)
                or any(a.suggested_quantity is not None for a in pending.ambiguous_items)
            )
            and not pending.extracted_prices
        )
        if pending.action_type == "place_order" or is_order_clarification:
            products = self.db.query(Product).all()
            alias_index = _build_alias_index(products)
            clauses = _split_clauses(_normalize_text(normalized))
            updated_orders = list(pending.extracted_orders)
            followup_ambiguous: List[AmbiguousItem] = []
            applied_any = False

            for clause in clauses:
                prod, matched_alias, confidence, match_type = _match_product_with_confidence(
                    clause, alias_index
                )
                new_qty = _extract_number(clause)
                new_unit = _extract_unit(clause)
                if (
                    new_qty is None
                    and is_order_clarification
                    and len(clauses) == 1
                    and len(pending.ambiguous_items) == 1
                    and pending.ambiguous_items[0].suggested_quantity is not None
                ):
                    new_qty = pending.ambiguous_items[0].suggested_quantity
                    new_unit = new_unit or pending.ambiguous_items[0].suggested_unit
                if prod is not None and match_type != "uncertain" and new_qty is not None and new_qty > 0:
                    applied_any = True
                    unit_val = new_unit or prod.unit
                    item_obj = ExtractedOrderItem(
                        product_id=prod.id,
                        product_name=prod.name,
                        spoken_name=(matched_alias or prod.name).title(),
                        quantity=new_qty,
                        unit=unit_val,
                        unit_price=prod.price,
                        subtotal=round(new_qty * prod.price, 2),
                        is_available=prod.is_active,
                        confidence=confidence,
                        match_type=match_type,  # type: ignore[arg-type]
                    )
                    found_idx = next(
                        (
                            idx
                            for idx, existing in enumerate(updated_orders)
                            if existing.product_name.lower() == prod.name.lower()
                        ),
                        None,
                    )
                    if found_idx is not None:
                        updated_orders[found_idx] = item_obj
                    else:
                        updated_orders.append(item_obj)
                elif match_type == "uncertain" and prod is not None:
                    followup_ambiguous.append(
                        AmbiguousItem(
                            spoken_text=clause,
                            reason=(
                                f"Uncertain match: did you mean '{prod.name}' "
                                f"({int(confidence * 100)}% match)?"
                            ),
                            suggested_product=prod.name,
                            suggested_product_id=prod.id,
                            suggested_quantity=new_qty,
                            suggested_unit=new_unit or prod.unit,
                            confidence=confidence,
                            missing_field="unknown_item",
                        )
                    )
                else:
                    cand = _extract_candidate_product_phrase(clause)
                    if cand or new_qty is not None:
                        followup_ambiguous.append(
                            AmbiguousItem(
                                spoken_text=clause,
                                reason=f"'{cand or clause}' is not in your price list.",
                                suggested_product=cand.title() if cand else None,
                                suggested_quantity=new_qty,
                                suggested_unit=new_unit or "kg",
                                missing_field="unknown_item" if cand else "product",
                            )
                        )

            if applied_any and not followup_ambiguous:
                total = round(sum(i.subtotal for i in updated_orders), 2)
                next_pending = VoicePendingContext(
                    action_type="place_order",
                    extracted_orders=updated_orders,
                    ambiguous_items=[],
                    customer_name=pending.customer_name,
                    raw_transcript=f"{pending.raw_transcript} | {request.transcript}",
                )
                if request.session_id:
                    _VOICE_SESSION_STORE[request.session_id] = next_pending
                items_summary = ", ".join(
                    f"{_format_num(i.quantity)} {i.unit} {i.product_name} (₹{_format_num(i.subtotal)})"
                    for i in updated_orders
                )
                prompt = f"Order for {pending.customer_name}: {items_summary}. Total = ₹{_format_num(total)}. Confirm order?"
                reply = self._localized_order_reply(
                    request.language, pending.customer_name, total, needs_clarification=False
                )
                return VoiceProcessResponse(
                    intent="place_order",
                    language=request.language,
                    transcript=request.transcript,
                    normalized_transcript=normalized,
                    speech_engine=engine_name,
                    extracted_orders=updated_orders,
                    calculated_total=total,
                    confirmation_prompt=prompt,
                    voice_reply=reply,
                    tts_text=reply,
                    requires_confirmation=True,
                    needs_clarification=False,
                    customer_name=pending.customer_name,
                    conversation_state="awaiting_confirmation",
                    pending_context=next_pending,
                )

            if followup_ambiguous:
                total = round(sum(i.subtotal for i in updated_orders), 2)
                next_pending = VoicePendingContext(
                    action_type="clarify_uncertain_item",
                    extracted_orders=updated_orders,
                    ambiguous_items=followup_ambiguous,
                    customer_name=pending.customer_name,
                    raw_transcript=f"{pending.raw_transcript} | {request.transcript}",
                )
                if request.session_id:
                    _VOICE_SESSION_STORE[request.session_id] = next_pending
                reasons = "; ".join(a.reason for a in followup_ambiguous)
                prompt = (
                    f"Clarification needed: {reasons} Please repeat unclear item(s) "
                    "(e.g. '2 kilo tamatar') or save for shopkeeper review — "
                    "incomplete orders cannot be confirmed as complete bills."
                )
                reply = self._localized_uncertain_match_tts(
                    request.language, followup_ambiguous[0].suggested_product
                )
                return VoiceProcessResponse(
                    intent="place_order",
                    language=request.language,
                    transcript=request.transcript,
                    normalized_transcript=normalized,
                    speech_engine=engine_name,
                    extracted_orders=updated_orders,
                    ambiguous_items=followup_ambiguous,
                    calculated_total=total,
                    confirmation_prompt=prompt,
                    voice_reply=reply,
                    tts_text=reply,
                    requires_confirmation=True,
                    needs_clarification=True,
                    mark_for_review=not applied_any or request.clarification_attempt >= 1,
                    customer_name=pending.customer_name,
                    conversation_state="awaiting_clarification",
                    pending_context=next_pending,
                )

        return None

    def _promote_ambiguous_confirmation(
        self,
        request: VoiceProcessRequest,
        normalized: str,
        engine_name: str,
        pending: VoicePendingContext,
    ) -> VoiceProcessResponse:
        # Promote suggested new products or suggested catalog matches when user says "Haan/Yes"
        if pending.extracted_prices or any(
            a.suggested_price is not None for a in pending.ambiguous_items
        ):
            items: List[ExtractedPriceItem] = list(pending.extracted_prices)
            for amb in pending.ambiguous_items:
                if amb.suggested_product and amb.suggested_price is not None:
                    items.append(
                        ExtractedPriceItem(
                            product_id=amb.suggested_product_id,
                            product_name=amb.suggested_product,
                            spoken_name=amb.suggested_product,
                            price=amb.suggested_price,
                            unit=amb.suggested_unit or "kg",
                            is_new_product=amb.missing_field == "new_product_approval",
                            confidence=amb.confidence or 1.0,
                            match_type="new_product"
                            if amb.missing_field == "new_product_approval"
                            else "fuzzy",
                        )
                    )
            if items:
                updated_products, broadcast_log = execute_price_confirmation(
                    db=self.db,
                    items=[
                        PriceConfirmItem(
                            product_id=p.product_id,
                            product_name=p.product_name,
                            price=p.price,
                            unit=p.unit,
                            spoken_name=p.spoken_name,
                        )
                        for p in items
                    ],
                    language=request.language,
                    broadcast_to_customers=True,
                )
                self._clear_session(request.session_id)
                reply = self._localized_price_updated_reply(request.language)
                return VoiceProcessResponse(
                    intent="voice_confirmed",
                    language=request.language,
                    transcript=request.transcript,
                    normalized_transcript=normalized,
                    speech_engine=engine_name,
                    extracted_prices=items,
                    confirmation_prompt=reply,
                    voice_reply=reply,
                    tts_text=reply,
                    requires_confirmation=False,
                    needs_clarification=False,
                    conversation_state="completed",
                    pending_context=None,
                    executed_action="prices_updated",
                    action_result={
                        "updated_count": len(updated_products),
                        "updated_products": [
                            {"id": p.id, "name": p.name, "price": p.price, "unit": p.unit}
                            for p in updated_products
                        ],
                        "broadcast_log": (
                            {
                                "id": broadcast_log.id,
                                "message": broadcast_log.message,
                                "language": broadcast_log.language,
                                "recipient_count": broadcast_log.recipient_count,
                                "recipients_summary": broadcast_log.recipients_summary,
                                "created_at": broadcast_log.created_at.isoformat(),
                            }
                            if broadcast_log
                            else None
                        ),
                    },
                )

        # Never confirm an incomplete order that still has unresolved items
        if pending.action_type == "clarify_uncertain_item" and (
            pending.extracted_orders
            or any(a.suggested_quantity is not None for a in pending.ambiguous_items)
        ):
            total = round(sum(i.subtotal for i in pending.extracted_orders), 2)
            reasons = "; ".join(a.reason for a in pending.ambiguous_items)
            prompt = (
                f"Cannot confirm incomplete order: {reasons}. "
                "Please repeat the unclear item or mark for shopkeeper review."
            )
            reply = self._localized_uncertain_match_tts(
                request.language,
                pending.ambiguous_items[0].suggested_product
                if pending.ambiguous_items
                else None,
            )
            return VoiceProcessResponse(
                intent="place_order",
                language=request.language,
                transcript=request.transcript,
                normalized_transcript=normalized,
                speech_engine=engine_name,
                extracted_orders=pending.extracted_orders,
                ambiguous_items=pending.ambiguous_items,
                calculated_total=total,
                confirmation_prompt=prompt,
                voice_reply=reply,
                tts_text=reply,
                requires_confirmation=True,
                needs_clarification=True,
                mark_for_review=True,
                customer_name=pending.customer_name,
                conversation_state="awaiting_clarification",
                pending_context=pending,
            )

        # Fallback: ask to repeat clearly
        prompt = self._localized_clarification_prompt(request.language)
        return VoiceProcessResponse(
            intent="unknown",
            language=request.language,
            transcript=request.transcript,
            normalized_transcript=normalized,
            speech_engine=engine_name,
            confirmation_prompt=prompt,
            voice_reply=prompt,
            tts_text=prompt,
            requires_confirmation=False,
            needs_clarification=True,
            conversation_state="awaiting_clarification",
        )

    def _localized_price_updated_reply(self, language: str) -> str:
        if language == "kn":
            return "ಬೆಲೆಗಳು ಅಪ್‌ಡೇಟ್ ಆಗಿವೆ ಮತ್ತು ಗ್ರಾಹಕರಿಗೆ ಕಳುಹಿಸಲಾಗಿದೆ."
        if language == "ta":
            return "விலைகள் புதுப்பிக்கப்பட்டன, வாடிக்கையாளர்களுக்கு அனுப்பப்பட்டது."
        return "दाम अपडेट हो गए हैं और ग्राहकों को भेज दिए गए हैं।"

    def _localized_order_confirmed_reply(
        self, language: str, customer_name: str, total: float
    ) -> str:
        t = _format_num(total)
        if language == "kn":
            return f"{customer_name} ಅವರ ಆರ್ಡರ್ ಖಚಿತವಾಗಿದೆ, ಒಟ್ಟು {t} ರೂಪಾಯಿ."
        if language == "ta":
            return f"{customer_name} ஆர்டர் உறுதி செய்யப்பட்டது, மொத்தம் {t} ரூபாய்."
        return f"{customer_name} का ऑर्डर कन्फर्म हो गया है, कुल {t} रुपये।"

    def _localized_cancel_reply(self, language: str) -> str:
        if language == "kn":
            return "ರದ್ದುಗೊಳಿಸಲಾಗಿದೆ. ಯಾವುದೇ ಬದಲಾವಣೆ ಮಾಡಲಾಗಿಲ್ಲ."
        if language == "ta":
            return "ரத்து செய்யப்பட்டது. எந்த மாற்றமும் செய்யப்படவில்லை."
        return "रद्द कर दिया गया है। कोई बदलाव सेव नहीं हुआ।"

    def _native_product_label(self, product_name: str, language: str) -> str:
        mapping = NATIVE_PRODUCT_NAMES.get(product_name.lower(), {})
        return mapping.get(language, product_name)

    def _build_price_confirm_prompt(
        self, language: str, items: List[ExtractedPriceItem]
    ) -> str:
        parts = [f"{item.spoken_name} {_format_num(item.price)}" for item in items]
        summary = ", ".join(parts)
        if language == "kn":
            return f"{summary}. Customers ge kalisala?"
        if language == "ta":
            return f"{summary}. Customers ku anuppattuma?"
        return f"{summary}. Customers ko bheju?"

    def _build_native_price_tts(
        self, language: str, items: List[ExtractedPriceItem]
    ) -> str:
        if language == "kn":
            parts = [
                f"{self._native_product_label(i.product_name, 'kn')} {_format_num(i.price)} ರೂಪಾಯಿ"
                for i in items
            ]
            return f"{', '.join(parts)}. ಗ್ರಾಹಕರಿಗೆ ಕಳುಹಿಸಲಾ?"
        if language == "ta":
            parts = [
                f"{self._native_product_label(i.product_name, 'ta')} {_format_num(i.price)} ரூபாய்"
                for i in items
            ]
            return f"{', '.join(parts)}. வாடிக்கையாளர்களுக்கு அனுப்பட்டும்மா?"
        parts = [
            f"{self._native_product_label(i.product_name, 'hi')} {_format_num(i.price)} रुपये"
            for i in items
        ]
        return f"{', '.join(parts)}। ग्राहकों को भेजूं?"

    def _localized_new_product_tts(
        self, language: str, product_name: str, price: Optional[float]
    ) -> str:
        price_str = _format_num(price) if price is not None else ""
        if language == "kn":
            return f"{product_name} ನಿಮ್ಮ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲ. {price_str} ರೂಪಾಯಿಗೆ ಹೊಸ ಐಟಂ ಸೇರಿಸಲಾ?"
        if language == "ta":
            return f"{product_name} உங்கள் பட்டியலில் இல்லை. {price_str} ரூபாய்க்கு புதிய பொருளாக சேர்க்கலாமா?"
        return f"{product_name} आपकी लिस्ट में नहीं है। क्या {price_str} रुपये में नया प्रोडक्ट जोड़ दूं?"

    def _localized_uncertain_match_tts(
        self, language: str, suggested_product: Optional[str]
    ) -> str:
        if suggested_product:
            native_name = self._native_product_label(suggested_product, language)
            if language == "kn":
                return f"ನೀವು ಹೇಳಿದ್ದು {native_name} ನಾ? ದಯವಿಟ್ಟು ಖಚಿತಪಡಿಸಿ."
            if language == "ta":
                return f"நீங்கள் சொன்னது {native_name} தானா? தயவுசெய்து உறுதிப்படுத்தவும்."
            return f"क्या आपका मतलब {native_name} से था? कृपया कन्फर्म करें।"
        return self._localized_clarification_prompt(language)

    def _localized_review_marked_reply(self, language: str) -> str:
        if language == "kn":
            return "ಕೆಲವು ಐಟಂಗಳು ಸ್ಪಷ್ಟವಾಗಿಲ್ಲ. ಶಾಪ್‌ಕೀಪರ್ ಪರಿಶೀಲನೆಗೆ ಗುರುತಿಸಲಾಗಿದೆ."
        if language == "ta":
            return "சில பொருட்கள் தெளிவாக இல்லை. கடைக்காரர் சரிபார்ப்பிற்கு குறிக்கப்பட்டது."
        return "कुछ आइटम स्पष्ट नहीं हैं। ऑर्डर शॉपकीपर रिव्यू के लिए सेव किया गया है।"

    def _localized_order_reply(
        self, language: str, customer_name: str, total: float, needs_clarification: bool
    ) -> str:
        total_str = _format_num(total)
        if needs_clarification:
            return self._localized_clarification_prompt(language)
        if language == "kn":
            return f"{customer_name} ಅವರ ಬಿಲ್ {total_str} ರೂಪಾಯಿ ಆಗಿದೆ. ಆರ್ಡರ್ ಖಚಿತಪಡಿಸಲಾ?"
        if language == "ta":
            return f"{customer_name} பில் {total_str} ரூபாய் ஆகியுள்ளது. ஆர்டர் உறுதி செய்யலாமா?"
        return f"{customer_name} का बिल {total_str} रुपये हुआ है। ऑर्डर कन्फर्म करूं?"

    def _localized_summary_reply(self, language: str, stats) -> str:
        rev = _format_num(stats.total_revenue_today)
        cnt = stats.total_orders_today
        if language == "kn":
            return f"ಇವತ್ತು {cnt} ಹೊಸ ಆರ್ಡರ್‌ಗಳು ಬಂದಿವೆ, ಒಟ್ಟು {rev} ರೂಪಾಯಿ ವ್ಯಾಪಾರವಾಗಿದೆ."
        if language == "ta":
            return f"இன்று {cnt} புதிய ஆர்டர்கள் வந்துள்ளன, மொத்தம் {rev} ரூபாய் விற்பனை."
        return f"आज {cnt} नए ऑर्डर आए हैं, कुल {rev} रुपये।"

    def _localized_clarification_prompt(self, language: str) -> str:
        if language == "kn":
            return "ಕ್ಷಮಿಸಿ, ಐಟಂ ಹೆಸರು ಮತ್ತು ಬೆಲೆ ಅಥವಾ ಪ್ರಮಾಣವನ್ನು ಸ್ಪಷ್ಟವಾಗಿ ಹೇಳಿ."
        if language == "ta":
            return "மன்னிக்கவும், பொருளின் பெயர் மற்றும் விலை அல்லது அளவை தெளிவாக சொல்லுங்கள்."
        return "माफ कीजिए, कृपया आइटम का नाम और दाम या मात्रा साफ-साफ बताएं।"
