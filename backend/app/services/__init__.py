"""Services package exports."""

from app.services.seed_service import seed_initial_data
from app.services.speech_service import (
    BaseSpeechAdapter,
    BrowserTranscriptAdapter,
    VoiceCommandParser,
    WhisperSpeechAdapter,
    WhisperUnavailableError,
    get_speech_adapter,
    get_speech_provider_status,
)
from app.services.stats_service import compute_dashboard_stats, compute_sales_report

__all__ = [
    "BaseSpeechAdapter",
    "BrowserTranscriptAdapter",
    "VoiceCommandParser",
    "WhisperSpeechAdapter",
    "WhisperUnavailableError",
    "compute_dashboard_stats",
    "compute_sales_report",
    "get_speech_adapter",
    "get_speech_provider_status",
    "seed_initial_data",
]
