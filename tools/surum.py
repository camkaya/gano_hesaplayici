#!/usr/bin/env python3
"""Yayın sürümünü artırır.

Her yayından (push) önce çalıştırın:

    python3 tools/surum.py          # sürümü 1 artırır
    python3 tools/surum.py 42       # sürümü 42 yapar
    python3 tools/surum.py --check  # dosyalar birbiriyle uyumlu mu?

Sürüm numarası üç yerde durur ve hepsi aynı olmalıdır:
  - version.json            : açık duran sayfalar bunu izler, numara büyüyünce kendini yeniler
  - index.html app-version  : çalışan sayfanın kendi sürümü
  - index.html ?v=…         : stil ve betik adresleri (tarayıcı eski kopyayı kullanmasın)
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
VERSION = ROOT / "version.json"
INDEX = ROOT / "index.html"

META = re.compile(r'(<meta name="app-version" content=")([^"]*)(">)')
ASSET = re.compile(r'((?:href|src)="(?!https?:)[^"?#]+\.(?:css|js))(?:\?v=([^"#]*))?(")')


def current():
    return int(json.loads(VERSION.read_text(encoding="utf-8"))["version"])


def check():
    html = INDEX.read_text(encoding="utf-8")
    want = str(current())
    found = {m.group(2) for m in META.finditer(html)} | {m.group(2) for m in ASSET.finditer(html)}
    if found != {want}:
        sys.exit(f"Sürüm uyumsuz: version.json {want}, index.html {sorted(map(str, found))}. tools/surum.py çalıştırın.")
    print(f"Sürüm {want}: dosyalar uyumlu.")


def bump(new):
    html = INDEX.read_text(encoding="utf-8")
    html, n_meta = META.subn(rf"\g<1>{new}\g<3>", html)
    html, n_asset = ASSET.subn(rf"\g<1>?v={new}\g<3>", html)
    if n_meta != 1 or n_asset < 1:
        sys.exit("index.html içinde app-version ya da stil/betik adresleri bulunamadı.")
    INDEX.write_text(html, encoding="utf-8")
    VERSION.write_text(json.dumps({"version": new}) + "\n", encoding="utf-8")
    print(f"Sürüm {new} ({n_asset} dosya adresi güncellendi).")


if __name__ == "__main__":
    arg = sys.argv[1] if len(sys.argv) > 1 else None
    if arg == "--check":
        check()
    else:
        bump(int(arg) if arg else current() + 1)
