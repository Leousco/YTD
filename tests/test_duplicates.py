"""Tests for duplicate-song detection in DownloadManager.

Uses a temp CONFIG_DIR and a mocked yt_dlp so no network calls are made.
"""
import json
import os
import sys
import threading
import types
from pathlib import Path
from unittest.mock import MagicMock, patch
import tempfile
import pytest

# ---------------------------------------------------------------------------
# Helpers to build a fake yt_dlp module so engine.py can be imported without
# the real yt_dlp installed in every environment.
# ---------------------------------------------------------------------------

def _make_fake_yt_dlp():
    mod = types.ModuleType("yt_dlp")
    mod.YoutubeDL = MagicMock()
    utils = types.ModuleType("yt_dlp.utils")
    class DownloadCancelled(Exception): pass
    utils.DownloadCancelled = DownloadCancelled
    mod.utils = utils
    sys.modules.setdefault("yt_dlp", mod)
    sys.modules.setdefault("yt_dlp.utils", utils)
    return mod


_make_fake_yt_dlp()

# Now import engine with the fake yt_dlp in place.
import importlib
import engine as _engine_module

# We will monkey-patch CONFIG_DIR per test via fixture.


# ---------------------------------------------------------------------------
# Fixture: isolated DownloadManager backed by a tmp dir
# ---------------------------------------------------------------------------

@pytest.fixture()
def tmp_manager(tmp_path, monkeypatch):
    """Return a fresh DownloadManager whose CONFIG_DIR is a temp directory."""
    monkeypatch.setattr(_engine_module, "CONFIG_DIR", tmp_path)
    monkeypatch.setattr(_engine_module, "HISTORY_FILE", tmp_path / "history.json")
    monkeypatch.setattr(_engine_module, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(_engine_module, "DOWNLOADED_FILE", tmp_path / "downloaded.json")
    # Reload-free: just create a new instance (it uses the module-level constants
    # for file paths, so we redirect the instance's file refs instead).
    mgr = _engine_module.DownloadManager.__new__(_engine_module.DownloadManager)
    mgr.lock = threading.RLock()
    mgr.changed = threading.Event()
    mgr.cancel_event = threading.Event()
    mgr.closing = threading.Event()
    mgr.procs = set()
    mgr.job = None
    mgr.queue = []
    mgr.done = None
    mgr.recent = []
    mgr.history = []
    mgr.settings = {}
    mgr.last_path = None
    mgr._downloaded = {}
    # Override the file path attrs on the instance level via a simple wrapper.
    return mgr


def _add_downloaded(mgr, vid, fkey, title, url, path, time_str="2026-01-01T00:00:00"):
    """Directly insert a record into the manager's index (simulates a past download)."""
    from engine import _index_key
    k = _index_key(vid, fkey)
    mgr._downloaded[k] = {
        "vid": vid, "format": fkey, "title": title,
        "url": url, "path": path, "time": time_str,
    }


def _make_file(tmp_path, name="song.mp3") -> str:
    p = tmp_path / name
    p.write_bytes(b"fake")
    return str(p)


YT_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
YT_VID = "dQw4w9WgXcQ"
YT_URL2 = "https://www.youtube.com/watch?v=AAAAAAAAAAA"  # exactly 11 chars
YT_URL3 = "https://www.youtube.com/watch?v=BBBBBBBBBBB"  # exactly 11 chars


# ---------------------------------------------------------------------------
# 1. Single-link MP3: already downloaded -> response has `ask`, no job.
# ---------------------------------------------------------------------------

def test_single_downloaded_returns_ask(tmp_manager, tmp_path):
    mgr = tmp_manager
    path = _make_file(tmp_path)
    _add_downloaded(mgr, YT_VID, "MP3", "Rick Astley", YT_URL, path)
    result = mgr.start([YT_URL], "MP3", "128 kbps", str(tmp_path), False)
    assert "ask" in result
    assert result["ask"]["url"] == YT_URL
    assert result["ask"]["title"] == "Rick Astley"
    assert result["ask"]["format"] == "MP3"
    # No job should have been created.
    assert mgr.job is None


# ---------------------------------------------------------------------------
# 2. Same song in a batch of 3: 2 download, 1 skipped.
# ---------------------------------------------------------------------------

def test_batch_one_dup_two_fresh(tmp_manager, tmp_path):
    mgr = tmp_manager
    path = _make_file(tmp_path)
    _add_downloaded(mgr, YT_VID, "MP3", "Rick Astley", YT_URL, path)

    with patch.object(_engine_module.DownloadManager, "_run"):
        result = mgr.start([YT_URL, YT_URL2, YT_URL3], "MP3", "128 kbps", str(tmp_path), False)

    assert "skipped" in result
    assert len(result["skipped"]) == 1
    assert result["skipped"][0]["url"] == YT_URL
    assert result["skipped"][0]["reason"] == "Already downloaded"
    # A job was created for the 2 fresh URLs.
    assert mgr.job is not None
    assert len(mgr.job["urls"]) == 2


# ---------------------------------------------------------------------------
# 3. Same song as MP4 -> NOT a duplicate for MP3 request.
# ---------------------------------------------------------------------------

def test_different_format_not_duplicate(tmp_manager, tmp_path):
    mgr = tmp_manager
    path = _make_file(tmp_path, "song.mp4")
    # Store as MP4.
    _add_downloaded(mgr, YT_VID, "MP4", "Rick Astley", YT_URL, path)

    # Request as MP3 -> should NOT hit the duplicate path.
    with patch.object(_engine_module.DownloadManager, "_run"):
        result = mgr.start([YT_URL], "MP3", "128 kbps", str(tmp_path), False)

    assert "ask" not in result
    assert "skipped" not in result or not result["skipped"]
    assert mgr.job is not None


# ---------------------------------------------------------------------------
# 4. More than 10 downloads, then re-request song #1 -> still detected.
# ---------------------------------------------------------------------------

def test_uncapped_index_detects_old_song(tmp_manager, tmp_path):
    mgr = tmp_manager
    # Add 12 songs to the index.
    paths = []
    for i in range(12):
        p = _make_file(tmp_path, f"song_{i}.mp3")
        paths.append(p)
        vid = f"V{i:010d}"   # exactly 11 chars, matches VID_RE [\w-]{11}
        url = f"https://www.youtube.com/watch?v={vid}"
        _add_downloaded(mgr, vid, "MP3", f"Song {i}", url, p)

    # Song #0 should still be detected even though history would cap at 10.
    vid0 = f"V{0:010d}"
    url0 = f"https://www.youtube.com/watch?v={vid0}"
    result = mgr.start([url0], "MP3", "128 kbps", str(tmp_path), False)
    assert "ask" in result


# ---------------------------------------------------------------------------
# 5. File deleted: not a duplicate.
# ---------------------------------------------------------------------------

def test_deleted_file_not_duplicate_single(tmp_manager, tmp_path):
    mgr = tmp_manager
    path = str(tmp_path / "gone.mp3")  # Does not exist.
    _add_downloaded(mgr, YT_VID, "MP3", "Rick Astley", YT_URL, path)

    with patch.object(_engine_module.DownloadManager, "_run"):
        result = mgr.start([YT_URL], "MP3", "128 kbps", str(tmp_path), False)

    assert "ask" not in result
    assert mgr.job is not None


def test_deleted_file_not_duplicate_batch(tmp_manager, tmp_path):
    mgr = tmp_manager
    path = str(tmp_path / "gone.mp3")  # Does not exist.
    _add_downloaded(mgr, YT_VID, "MP3", "Rick Astley", YT_URL, path)

    with patch.object(_engine_module.DownloadManager, "_run"):
        result = mgr.start([YT_URL, YT_URL2], "MP3", "128 kbps", str(tmp_path), False)

    # Both should be treated as fresh since the file is missing.
    assert not result.get("skipped")
    assert mgr.job is not None
    assert len(mgr.job["urls"]) == 2


# ---------------------------------------------------------------------------
# 6. Song in a running job -> second batch skips it with "Already in the queue".
# ---------------------------------------------------------------------------

def test_running_job_causes_queued_skip(tmp_manager, tmp_path):
    mgr = tmp_manager
    # Simulate a running job that includes YT_URL.
    fake_job = {
        "id": "aabbccdd",
        "n": 1,
        "total": 1,
        "urls": [YT_URL],
        "fmt": "MP3",
        "q": "128 kbps",
        "folder": str(tmp_path),
        "hevc": False,
        "titles": {},
        "frac": [0.0],
        "done_b": [0],
        "total_b": [0],
        "speed": [0],
        "eta": [0],
        "files": [{"url": YT_URL, "status": "Downloading", "title": "Rick Astley", "duration": None, "size": None}],
        "failures": [],
        "started": 1,
        "ok": 0,
        "fail": 0,
        "cancelled": 0,
        "finished": False,
        "status": "Downloading",
        "error": None,
        "last_path": None,
        "updated": 0,
    }
    mgr.job = fake_job

    with patch.object(_engine_module.DownloadManager, "_run"):
        result = mgr.start([YT_URL, YT_URL2], "MP3", "128 kbps", str(tmp_path), False)

    # YT_URL should be skipped; YT_URL2 should be queued.
    assert "skipped" in result
    skipped_urls = [s["url"] for s in result["skipped"]]
    assert YT_URL in skipped_urls
    assert result["skipped"][0]["reason"] == "Already in the queue"


# ---------------------------------------------------------------------------
# 7. All-duplicate batch -> no job created.
# ---------------------------------------------------------------------------

def test_all_duplicate_batch_no_job(tmp_manager, tmp_path):
    mgr = tmp_manager
    for url, vid in [(YT_URL, YT_VID), (YT_URL2, "AAAAAAAAAAA"), (YT_URL3, "BBBBBBBBBBB")]:
        p = _make_file(tmp_path, f"{vid}.mp3")
        _add_downloaded(mgr, vid, "MP3", f"Song {vid}", url, p)

    result = mgr.start([YT_URL, YT_URL2, YT_URL3], "MP3", "128 kbps", str(tmp_path), False)
    assert result.get("started") is False
    assert len(result["skipped"]) == 3
    assert mgr.job is None


# ---------------------------------------------------------------------------
# 8. force=True -> nothing skipped, no ask.
# ---------------------------------------------------------------------------

def test_force_skips_no_duplicate_check(tmp_manager, tmp_path):
    mgr = tmp_manager
    path = _make_file(tmp_path)
    _add_downloaded(mgr, YT_VID, "MP3", "Rick Astley", YT_URL, path)

    with patch.object(_engine_module.DownloadManager, "_run"):
        result = mgr.start([YT_URL], "MP3", "128 kbps", str(tmp_path), False, force=True)

    assert "ask" not in result
    assert "skipped" not in result or not result.get("skipped")
    assert mgr.job is not None


# ---------------------------------------------------------------------------
# 9. Clearing history leaves the index intact.
# ---------------------------------------------------------------------------

def test_clear_history_leaves_index(tmp_manager, tmp_path, monkeypatch):
    mgr = tmp_manager
    path = _make_file(tmp_path)
    _add_downloaded(mgr, YT_VID, "MP3", "Rick Astley", YT_URL, path)
    # Pretend history has one entry too.
    mgr.history = [{"vid": YT_VID, "format": "MP3", "title": "Rick Astley",
                    "url": YT_URL, "path": path, "time": "2026-01-01T00:00:00"}]
    # Redirect save_json to do nothing (we just check the in-memory state).
    monkeypatch.setattr(_engine_module, "save_json", lambda *a, **k: None)

    mgr.delete_history()
    assert mgr.history == []
    # Index should still have the entry.
    from engine import _index_key
    assert _index_key(YT_VID, "MP3") in mgr._downloaded


# ---------------------------------------------------------------------------
# 10. Downloading the same song twice leaves one record in the index.
# ---------------------------------------------------------------------------

def test_upsert_leaves_one_record(tmp_manager, tmp_path, monkeypatch):
    mgr = tmp_manager
    monkeypatch.setattr(_engine_module, "save_json", lambda *a, **k: None)

    path1 = _make_file(tmp_path, "song_v1.mp3")
    path2 = _make_file(tmp_path, "song_v2.mp3")
    mgr._upsert_index(YT_VID, "MP3", "Rick v1", YT_URL, path1, "2026-01-01T00:00:00")
    mgr._upsert_index(YT_VID, "MP3", "Rick v2", YT_URL, path2, "2026-06-01T00:00:00")

    from engine import _index_key
    assert len([k for k in mgr._downloaded if k.startswith(YT_VID)]) == 1
    rec = mgr._downloaded[_index_key(YT_VID, "MP3")]
    assert rec["title"] == "Rick v2"
    assert rec["path"] == path2


# ---------------------------------------------------------------------------
# 11. /api/duplicates equivalent: find_duplicates returns correct statuses
#     and never calls yt_dlp.
# ---------------------------------------------------------------------------

def test_find_duplicates_no_yt_dlp(tmp_manager, tmp_path):
    mgr = tmp_manager
    path_exists = _make_file(tmp_path, "exists.mp3")
    path_missing = str(tmp_path / "missing.mp3")

    # Song A: downloaded and file exists.
    _add_downloaded(mgr, YT_VID, "MP3", "Song A", YT_URL, path_exists)
    # Song B: in index but file missing -> not a duplicate.
    _add_downloaded(mgr, "AAAAAAAAAAAA", "MP3", "Song B", YT_URL2, path_missing)
    # Song C: not in index at all -> fresh.

    # Patch yt_dlp to raise if ever called.
    import yt_dlp as _yt
    _yt.YoutubeDL.side_effect = AssertionError("yt_dlp must not be called by find_duplicates")

    items = mgr.find_duplicates([YT_URL, YT_URL2, YT_URL3], "MP3", "128 kbps")
    statuses = {i["url"]: i["status"] for i in items}
    assert statuses.get(YT_URL) == "downloaded"
    assert YT_URL2 not in statuses   # file missing -> not returned
    assert YT_URL3 not in statuses   # never downloaded

    _yt.YoutubeDL.side_effect = None  # reset


# ---------------------------------------------------------------------------
# Bonus: fmt_key helper maps correctly.
# ---------------------------------------------------------------------------

def test_fmt_key_mapping():
    from engine import fmt_key, M4A_Q
    assert fmt_key("MP3", M4A_Q) == "M4A"
    assert fmt_key("MP3", "128 kbps") == "MP3"
    assert fmt_key("MP3", "320 kbps") == "MP3"
    assert fmt_key("MP4", "Best available") == "MP4"
    assert fmt_key("MP4", "1080p") == "MP4"
