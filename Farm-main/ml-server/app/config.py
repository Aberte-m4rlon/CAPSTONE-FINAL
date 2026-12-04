import os
from dotenv import load_dotenv

load_dotenv()

_origins = os.getenv(
    "ALLOWED_ORIGINS",
    "https://alpasfarm.tech,https://www.alpasfarm.tech,https://alpasfarm.site,https://alpasfarm.site",
)
ALLOWED_ORIGINS = [origin.strip().rstrip("/") for origin in _origins.split(",") if origin.strip() and origin.strip() != "*"]
if not ALLOWED_ORIGINS:
    ALLOWED_ORIGINS = ["https://alpasfarm.tech", "https://www.alpasfarm.tech", "https://alpasfarm.site", "https://alpasfarm.site"]

ALLOWED_ORIGIN_REGEX = os.getenv(
    "ALLOWED_ORIGIN_REGEX",
    r"^https://[a-zA-Z0-9-]+\.vercel\.app$",
).strip() or None
