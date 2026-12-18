#!/usr/bin/env python3
"""Convert the GN division spreadsheet(s) in data/ into public/data/gn-list.json.

Usage (from the repo root):
    pip install openpyxl
    python3 tools/build_gn_list.py

Every .xlsx in data/ is read and merged, so to add Colombo or Kalutara just drop
their sheet (same column layout) into data/ and run this script again, then
bump CACHE_NAME in public/sw.js and push.

Tamil names are intentionally left out — only English and Sinhala are kept.
"""
import json
import re
import sys
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "data"
OUT = ROOT / "public" / "data" / "gn-list.json"

REQUIRED = ["LIFe Code", "GN Code", "Name in Sinhala", "Name in English", "District", "Divisional Secretariat"]
# LRM / RLM marks are invisible junk; ZWJ (U+200D) is REQUIRED inside Sinhala conjuncts, so it stays.
JUNK = re.compile(r"[\u200e\u200f\u202a-\u202e]")


def clean(value):
    text = re.sub(r"\s+", " ", JUNK.sub("", str(value or "")))
    # In Sinhala a ZWJ is only meaningful right after a virama (U+0DCA), e.g. ක්‍ය ශ්‍රී.
    # Anywhere else (word start, after a vowel sign, doubled) it is a data-entry glitch.
    text = re.sub(r"(?<!\u0DCA)[\u200b-\u200d]", "", text)
    text = re.sub(r"\u0DCA[\u200b-\u200d]{2,}", "\u0DCA\u200d", text)
    return text.strip()


def split_trilingual(value, label):
    """'3: මීගමුව/ நீர்கொழும்பு/ Negombo' -> (3, 'මීගමුව', 'Negombo')"""
    parts = [clean(p) for p in clean(value).split("/")]
    if len(parts) != 3 or ":" not in parts[0]:
        raise ValueError(f"Unexpected {label} format: {value!r}")
    code, _, si = parts[0].partition(":")
    return int(code.strip()), si.strip(), parts[2]


def read_rows(path):
    wb = load_workbook(path, read_only=True, data_only=True)
    ws = wb.worksheets[0]
    header = None
    for row in ws.iter_rows(values_only=True):
        if header is None:
            if row and "LIFe Code" in row:      # skips the 'GN List' title row
                header = list(row)
            continue
        if not any(row):
            continue
        yield dict(zip(header, row))


def main():
    files = sorted(SRC_DIR.glob("*.xlsx"))
    if not files:
        sys.exit(f"No .xlsx files found in {SRC_DIR}")

    districts, ds_list, gn_rows, seen = {}, {}, [], set()
    for f in files:
        for r in read_rows(f):
            missing = [c for c in REQUIRED if not clean(r.get(c))]
            if missing:
                print(f"skip row (missing {missing}): {r}", file=sys.stderr)
                continue
            life = clean(r["LIFe Code"])
            if life in seen:
                continue
            seen.add(life)

            d_id, d_si, d_en = split_trilingual(r["District"], "District")
            s_id, s_si, s_en = split_trilingual(r["Divisional Secretariat"], "DS division")
            districts[d_id] = {"id": d_id, "si": d_si, "en": d_en}
            ds_list[(d_id, s_id)] = {"id": s_id, "d": d_id, "si": s_si, "en": s_en}
            gn_rows.append([life, clean(r["GN Code"]), clean(r["Name in Sinhala"]), clean(r["Name in English"]), d_id, s_id])

    gn_rows.sort(key=lambda g: (g[4], g[5], g[0]))
    data = {
        "version": 1,
        "districts": sorted(districts.values(), key=lambda x: x["id"]),
        "ds": sorted(ds_list.values(), key=lambda x: (x["d"], x["id"])),
        # [life_code, gn_code, name_si, name_en, district_id, ds_id]
        "gn": gn_rows,
    }

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(gn_rows)} GN divisions, {len(ds_list)} DS divisions, {len(districts)} district(s) -> {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
