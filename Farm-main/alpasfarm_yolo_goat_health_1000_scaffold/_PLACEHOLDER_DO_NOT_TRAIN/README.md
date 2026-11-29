# Placeholder Labels — DO NOT TRAIN

All 1,000 `.txt` files in `labels/{train,val,test}` were quarantined here from `alpasfarm_yolo_goat_health_1000_scaffold/labels/`.

**Why:**
- There are **no real images** in this scaffold (`images/` is absent).
- Although the original scaffold `README.md` described these files as empty placeholders, all 1,000 `.txt` files actually contain **synthetic placeholder bounding boxes** (jittered coordinates near image center matching `annotations_manifest_1000.csv`).
- They are **NOT** ground-truth annotations and must **NEVER** be used for model training or evaluation.
