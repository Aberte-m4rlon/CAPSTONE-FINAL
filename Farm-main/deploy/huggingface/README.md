---
title: AlpasFarm ML Server
emoji: 🐐
colorFrom: green
colorTo: emerald
sdk: docker
app_port: 8000
pinned: false
---

# AlpasFarm ML Inference Server (Hugging Face Docker Space)

Docker Space running FastAPI + Ultralytics YOLO11n + PyTorch CPU for goat/sheep detection, animal Re-ID, and sheep activity classification.

## Required Space Secrets & Variables
Set these under **Space Settings -> Variables and secrets**:

- `SPECIES_API_KEY` *(Secret)*: Random 32+ char token matching `ML_API_SECRET` in Vercel.
- `ALLOWED_ORIGINS` *(Variable)*: Your Vercel production URL, e.g. `https://alpasfarm.vercel.app`.
- `YOLO_MODEL_VERSION` *(Variable, optional)*: e.g. `alpasfarm-v1` (or `new-model-pending` if no `best.pt`).
- `YOLO_SPECIES_MODEL_PATH` *(Variable, optional)*: `/app/models/active/best.pt` (if `best.pt` is uploaded).
