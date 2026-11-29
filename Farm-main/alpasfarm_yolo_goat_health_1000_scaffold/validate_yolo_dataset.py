import argparse
import collections
import sys
from pathlib import Path
import yaml

IMG_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def resolve_split_dir(dataset_root: Path, value: str | None, default_rel: str) -> Path:
    rel = Path(value) if value else Path(default_rel)
    return rel if rel.is_absolute() else (dataset_root / rel)


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate a YOLO dataset directory.")
    parser.add_argument(
        "--data",
        type=Path,
        default=Path(__file__).resolve().parent / "data.yaml",
        help="Path to data.yaml",
    )
    args = parser.parse_args()

    data_yaml = args.data.resolve()
    if not data_yaml.is_file():
        print(f"ERROR: data.yaml not found: {data_yaml}", file=sys.stderr)
        return 1

    data = yaml.safe_load(data_yaml.read_text(encoding="utf-8")) or {}
    names = data.get("names", {})
    if isinstance(names, list):
        class_names = {i: n for i, n in enumerate(names)}
    elif isinstance(names, dict):
        class_names = {int(k): v for k, v in names.items()}
    else:
        print(f"ERROR: Invalid 'names' in {data_yaml}", file=sys.stderr)
        return 1

    raw_path = data.get("path", ".")
    dataset_root = Path(raw_path)
    if not dataset_root.is_absolute():
        dataset_root = (data_yaml.parent / dataset_root).resolve()

    has_error = False
    for split in ["train", "val", "test"]:
        split_val = data.get(split)
        if split_val is None and split == "test":
            continue
        image_dir = resolve_split_dir(dataset_root, split_val, f"images/{split}")
        if "images" in image_dir.parts:
            idx = len(image_dir.parts) - 1 - image_dir.parts[::-1].index("images")
            label_dir = Path(*image_dir.parts[:idx], "labels", *image_dir.parts[idx + 1 :])
        else:
            label_dir = dataset_root / "labels" / split

        if not image_dir.is_dir():
            print(f"ERROR [{split}]: Missing images directory: {image_dir}", file=sys.stderr)
            has_error = True
            continue

        images = sorted(
            p for p in image_dir.iterdir() if p.is_file() and p.suffix.lower() in IMG_EXTS
        )
        if not images:
            print(f"ERROR [{split}]: Images directory is empty: {image_dir}", file=sys.stderr)
            has_error = True
            continue

        labels = sorted(label_dir.glob("*.txt")) if label_dir.is_dir() else []
        image_stems = {p.stem for p in images}
        label_stems = {p.stem for p in labels}

        orphan_images = sorted(image_stems - label_stems)
        orphan_labels = sorted(label_stems - image_stems)

        empty_labels = 0
        bad_boxes = []
        class_counts: collections.Counter[int] = collections.Counter()

        for img in images:
            lbl = label_dir / f"{img.stem}.txt"
            if not lbl.is_file():
                continue
            lines = [ln.strip() for ln in lbl.read_text(encoding="utf-8", errors="replace").splitlines() if ln.strip()]
            if not lines:
                empty_labels += 1
                continue
            for ln in lines:
                parts = ln.split()
                if len(parts) != 5:
                    bad_boxes.append((img.name, ln))
                    continue
                try:
                    c_raw, x, y, w, h = map(float, parts)
                    c = int(c_raw)
                except ValueError:
                    bad_boxes.append((img.name, ln))
                    continue
                if c not in class_names or not (0 <= x <= 1 and 0 <= y <= 1 and 0 < w <= 1 and 0 < h <= 1):
                    bad_boxes.append((img.name, ln))
                    continue
                class_counts[c] += 1

        if orphan_images or orphan_labels or bad_boxes:
            has_error = True

        cls_summary = {f"{cid}:{class_names[cid]}": class_counts[cid] for cid in sorted(class_counts)}
        print(
            f"[{split}] images={len(images)} labels={len(labels)} "
            f"empty_labels={empty_labels} orphan_images={len(orphan_images)} "
            f"orphan_labels={len(orphan_labels)} bad_boxes={len(bad_boxes)} "
            f"per_class={cls_summary}"
        )
        if orphan_images:
            print(f"  orphan_images sample: {orphan_images[:5]}", file=sys.stderr)
        if orphan_labels:
            print(f"  orphan_labels sample: {orphan_labels[:5]}", file=sys.stderr)
        if bad_boxes:
            print(f"  bad_boxes sample: {bad_boxes[:5]}", file=sys.stderr)

    return 1 if has_error else 0


if __name__ == "__main__":
    raise SystemExit(main())
