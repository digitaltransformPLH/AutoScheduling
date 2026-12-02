"""sync-attendance: copy new / changed HR attendance workbooks from the OneDrive-synced SharePoint folder."""
import os

from auto_scheduling.backtest import attendance_sync as sync


def test_sync_copies_new_and_changed_files_only(tmp_path):
    src, cache = tmp_path / "HR_Bang cham cong" / "2026", tmp_path / "cache"
    (src / "T11").mkdir(parents=True)
    a = src / "T11" / "Bang cham cong 2184.xlsx"
    a.write_bytes(b"v1")
    (src / "~$Bang cham cong 2184.xlsx").write_bytes(b"lock")              # Excel lock file is skipped
    items = sync.sync_files(src, cache)
    assert [(i.source.name, i.status) for i in items] == [("Bang cham cong 2184.xlsx", "mới")]
    assert (cache / "T11" / "Bang cham cong 2184.xlsx").read_bytes() == b"v1"
    sync.save_manifest(cache, src, items)
    assert [i.status for i in sync.sync_files(src, cache)] == ["không đổi"]
    a.write_bytes(b"version 2")
    os.utime(a, (a.stat().st_atime, a.stat().st_mtime + 10))
    assert [i.status for i in sync.sync_files(src, cache)] == ["đã đổi"]


def test_find_source_in_onedrive(tmp_path, monkeypatch):
    od = tmp_path / "OneDrive - WIN"
    target = od / "BI01- Finance" / "Data" / "Labor" / "HR_Bang cham cong" / "2026"
    target.mkdir(parents=True)
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.delenv("OneDriveCommercial", raising=False)
    monkeypatch.delenv("OneDrive", raising=False)
    assert sync.find_source(2026) == target
    assert sync.find_source(2025) == target.parent                        # no year folder -> the HR folder itself


def test_find_source_onedrive_shortcut(tmp_path, monkeypatch):
    """OneDrive shortcut of a SharePoint sub-folder: 'OneDrive - <org>/Shortcuts/<site> - <folder>'."""
    sc = tmp_path / "OneDrive - WIN" / "Shortcuts" / "PhucLong-PowerBi_Tài_Chính - 2026"
    sc.mkdir(parents=True)
    (sc / "Bang cham cong_Ops Direct_Toan quoc_11.2026.XLSX").write_bytes(b"x")
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.delenv("OneDriveCommercial", raising=False)
    monkeypatch.delenv("OneDrive", raising=False)
    assert sync.find_source(2026) == sc


def test_adjustment_files():
    from auto_scheduling.backtest.attendance import is_adjustment
    assert is_adjustment("Bang cham cong_Ops Direct_Toan quoc_10.2026_ADJ.xlsx")
    assert not is_adjustment("Bang cham cong_Ops Direct_Toan quoc_10.2026.XLSX")
