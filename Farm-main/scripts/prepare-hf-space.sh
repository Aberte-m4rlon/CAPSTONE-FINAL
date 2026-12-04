#!/usr/bin/env bash
set -euo pipefail

# Builds a clean Hugging Face Docker Space folder at ./hf-space-bundle (outside Git tracking)
# Usage: bash scripts/prepare-hf-space.sh [output_dir]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$ROOT_DIR/hf-space-bundle}"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/app" "$OUT_DIR/models/active"

cp -r "$ROOT_DIR/ml-server/app/." "$OUT_DIR/app/"
cp "$ROOT_DIR/ml-server/Dockerfile" "$OUT_DIR/Dockerfile"
cp "$ROOT_DIR/ml-server/requirements.txt" "$OUT_DIR/requirements.txt"
cp "$ROOT_DIR/ml-server/healthcheck.py" "$OUT_DIR/healthcheck.py"
cp "$ROOT_DIR/deploy/huggingface/README.md" "$OUT_DIR/README.md"

if [ -f "$ROOT_DIR/ml-server/models/active/best.pt" ]; then
  cp "$ROOT_DIR/ml-server/models/active/best.pt" "$OUT_DIR/models/active/best.pt"
  # Ensure Dockerfile copies models/active/ into image when best.pt is bundled
  sed -i 's|COPY healthcheck.py ./healthcheck.py|COPY healthcheck.py ./healthcheck.py\nCOPY models/active/ ./models/active/|' "$OUT_DIR/Dockerfile"
  echo "Included models/active/best.pt in bundle."
else
  cp "$ROOT_DIR/ml-server/models/active/README.md" "$OUT_DIR/models/active/README.md"
  echo "NOTE: ml-server/models/active/best.pt not found. Custom species detector will stay model_unavailable until best.pt is added."
fi

cat > "$OUT_DIR/.dockerignore" <<'EOF'
.venv
__pycache__
**/__pycache__
*.py[cod]
runs
.env
.env.*
EOF

echo "Ready! Push or upload everything inside $OUT_DIR to your Hugging Face Docker Space."
