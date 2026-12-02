"""Fetch the payroll attendance files (bảng chấm công HR) from the Finance SharePoint folder [DECISION 02-Dec-2026].

Source: SharePoint PhucLong-PowerBi_Tài_Chính > BI01- Finance/Data/Labor/HR_Bang cham cong/<năm>. No API login: the folder
is synced to this PC by OneDrive ("Thêm lối tắt vào Tệp của tôi" / "Đồng bộ"), so the files are plain local files and
OneDrive downloads them on first read (Files On-Demand). Each new or changed .xlsx is copied to a local cache and, with
`load`, written to sched.actual_attendance (+ sched.actual_roster) like `load-attendance`. A manifest keeps what was done.
"""
from __future__ import annotations

import json
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

FOLDER_NAMES = ("HR_Bang cham cong", "HR_Bảng chấm công")


def _roots() -> list[Path]:
    """OneDrive / SharePoint sync roots of the user (OneDrive - <org>, <org> SharePoint libraries)."""
    home = Path(os.environ.get("USERPROFILE") or Path.home())
    out: list[Path] = []
    for env in ("OneDriveCommercial", "OneDrive"):
        v = os.environ.get(env)
        if v and Path(v).is_dir():
            out.append(Path(v))
    for d in home.iterdir() if home.is_dir() else []:
        if d.is_dir() and (d.name.startswith("OneDrive") or "Masan" in d.name or "SharePoint" in d.name):
            out.append(d)
    seen, uniq = set(), []
    for p in out:
        if p.resolve() not in seen:
            seen.add(p.resolve())
            uniq.append(p)
    return uniq


def _has_attendance(d: Path, year: int | None) -> bool:
    try:
        return any("cham cong" in f.name.lower() and (not year or str(year) in f.name) for f in d.glob("*.xls*"))
    except OSError:
        return False


def find_source(year: int | None = None, max_depth: int = 6) -> Path | None:
    """First synced 'HR_Bang cham cong' folder (its <year> sub-folder when present), else a folder holding the
    'Bang cham cong ... <year>' workbooks: OneDrive puts the shortcut of a SharePoint sub-folder in
    'OneDrive - <org>/Shortcuts/<site> - <folder>' (e.g. 'PhucLong-PowerBi_Tài_Chính - 2026')."""
    for root in _roots():
        shortcuts = root / "Shortcuts"
        if shortcuts.is_dir():
            for c in sorted(shortcuts.iterdir(), key=lambda x: (str(year or "") not in x.name, x.name)):
                if c.is_dir() and (c.name in FOLDER_NAMES or _has_attendance(c, year)):
                    return c
    for root in _roots():
        stack = [(root, 0)]
        while stack:
            d, depth = stack.pop()
            try:
                children = [c for c in d.iterdir() if c.is_dir()]
            except OSError:
                continue
            for c in children:
                if c.name in FOLDER_NAMES:
                    sub = c / str(year) if year else None
                    return sub if sub and sub.is_dir() else c
                if year and c.name == str(year) and _has_attendance(c, None):
                    return c
                if depth + 1 < max_depth and not c.name.startswith("."):
                    stack.append((c, depth + 1))
    return None


@dataclass
class SyncItem:
    source: Path
    cached: Path
    status: str                                    # mới / đã đổi / không đổi / lỗi
    rows: int = 0
    stores: list[str] = field(default_factory=list)
    message: str = ""


def _manifest(cache: Path) -> dict:
    p = cache / "_manifest.json"
    try:
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    except (OSError, ValueError):
        return {}


def sync_files(source: Path, cache: Path, pattern: str = "*.xls*", force: bool = False) -> list[SyncItem]:
    """Copy new / changed workbooks of `source` (recursive) to `cache`; returns what changed (copy = OneDrive download)."""
    cache.mkdir(parents=True, exist_ok=True)
    man = _manifest(cache)
    items: list[SyncItem] = []
    # monthly files before their "_ADJ" corrections ('.' sorts before '_')
    for f in sorted(source.rglob(pattern), key=lambda x: str(x).lower()):
        if f.name.startswith("~$") or not f.is_file():
            continue
        st = f.stat()
        key = str(f.relative_to(source))
        sig = {"mtime": int(st.st_mtime), "size": st.st_size}
        old = man.get(key)
        target = cache / key
        if not force and old and old.get("mtime") == sig["mtime"] and old.get("size") == sig["size"] and target.exists():
            items.append(SyncItem(f, target, "không đổi"))
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(f, target)
            items.append(SyncItem(f, target, "đã đổi" if old else "mới"))
        except OSError as exc:
            items.append(SyncItem(f, target, "lỗi", message=f"không tải được: {exc}"))
    return items


def save_manifest(cache: Path, source: Path, items: list[SyncItem]) -> None:
    man = _manifest(cache)
    for it in items:
        if it.status in ("mới", "đã đổi", "không đổi") and it.source.exists():
            st = it.source.stat()
            prev = man.get(str(it.source.relative_to(source)), {})
            man[str(it.source.relative_to(source))] = {
                "mtime": int(st.st_mtime), "size": st.st_size,
                "rows": it.rows or prev.get("rows", 0), "stores": it.stores or prev.get("stores", [])}
    (cache / "_manifest.json").write_text(json.dumps(man, ensure_ascii=False, indent=1), encoding="utf-8")
