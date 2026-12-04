FROM python:3.10-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libgl1 \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender1 \
    libxcb1 \
    tesseract-ocr \
    && rm -rf /var/lib/apt/lists/*

# Copy requirements and install
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Bundle the small COCO model used to reject people misclassified as livestock.
# This keeps runtime detection independent from a first-use download.
ENV YOLO_CONFIG_DIR=/tmp/ultralytics \
    HOME=/tmp \
    PYTHONUNBUFFERED=1
RUN mkdir -p /tmp/ultralytics && python -c "from ultralytics import YOLO; model = YOLO('yolo11n.pt'); assert 0 in model.names"

# Copy application source
COPY app/ ./app/
COPY healthcheck.py ./healthcheck.py

# Prepare writable runtime dirs for both Docker root and Hugging Face non-root (UID 1000)
RUN mkdir -p /app/runs/reid_gallery /app/runs/self_learning /app/models/active \
    && chmod -R a+rX /app \
    && chmod -R 777 /app/runs /app/models /tmp/ultralytics

# Expose port
EXPOSE 8000

# Start uvicorn — use PORT env var (Cloud Run / HF Spaces), default 8000
CMD uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
