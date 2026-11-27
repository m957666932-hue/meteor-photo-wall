"""Local importer tests; every import runs in a temporary project."""
import base64
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/add-photo.py"
SPEC = importlib.util.spec_from_file_location("add_photo", SCRIPT)
IMPORTER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(IMPORTER)
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZQAAAABJRU5ErkJggg==")


class PhotoImportTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.area = Path(self.temporary.name)
        self.root = self.area / "project"
        self.dist = self.root / "dist"
        self.dist.mkdir(parents=True)
        self.source = self.area / "Summer Day.PNG"
        self.source.write_bytes(PNG)
        self.photos = self.dist / "photos.json"
        self.stories = self.dist / "stories.json"
        self.write_catalogs({"photos": [{"id": "original", "src": "assets/photos/original.jpg", "photographer": "Original credit"}]}, {"journal": [], "stories": []})

    def write_catalogs(self, photos, stories):
        self.photos.write_text(json.dumps(photos, ensure_ascii=False) + "\n", encoding="utf-8")
        self.stories.write_text(json.dumps(stories, ensure_ascii=False) + "\n", encoding="utf-8")

    def read(self, path):
        return json.loads(path.read_text(encoding="utf-8"))

    def snapshot(self):
        return {str(path.relative_to(self.root)): path.read_bytes() for path in self.root.rglob("*") if path.is_file()}

    def assert_unchanged(self, before):
        self.assertEqual(self.snapshot(), before)
        self.assertFalse(list(self.root.rglob("*.tmp")))

    def test_legacy_call_keeps_signature_credit_and_source(self):
        stories_before = self.stories.read_bytes()
        relative = IMPORTER.add_photo(self.root, self.source, "summer", "海边的一天", "本人")
        self.assertEqual(relative, "assets/photos/summer.png")
        self.assertEqual((self.dist / relative).read_bytes(), PNG)
        self.assertEqual(self.source.read_bytes(), PNG)
        data = self.read(self.photos)["photos"]
        self.assertEqual(data[0]["photographer"], "Original credit")
        self.assertEqual(data[1]["description"], "海边的一天")
        self.assertIn("海边的一天".encode("utf-8"), self.photos.read_bytes())
        self.assertEqual(self.stories.read_bytes(), stories_before)

    def test_automatic_slugs_are_unique_and_chinese_names_use_uuid(self):
        first = IMPORTER.add_photo(self.root, self.source)
        second = IMPORTER.add_photo(self.root, self.source)
        self.assertEqual(first, "assets/photos/summer-day.png")
        self.assertEqual(second, "assets/photos/summer-day-2.png")
        chinese = self.area / "大学生活2026.png"
        chinese.write_bytes(PNG)
        result = IMPORTER.add_photo(self.root, chinese)
        self.assertRegex(result, r"^assets/photos/photo-[0-9a-f]{8}\.png$")

    def test_existing_files_are_never_overwritten_by_automatic_or_explicit_ids(self):
        folder = self.dist / "assets/photos"
        folder.mkdir(parents=True)
        old = folder / "summer-day.png"
        old.write_bytes(b"private original")
        self.assertEqual(IMPORTER.add_photo(self.root, self.source), "assets/photos/summer-day-2.png")
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "File already exists"):
            IMPORTER.add_photo(self.root, self.source, "summer-day")
        self.assert_unchanged(before)
        self.assertEqual(old.read_bytes(), b"private original")

    def test_new_story_and_append_preserve_chapter_order_and_metadata(self):
        IMPORTER.add_photo(self.root, self.source, "first", title="初入大学", description="校园正门", date="2026-09-01", text="报到第一天", story="college", story_title="我的大学生活", line=1200, caption="第一张照片")
        IMPORTER.add_photo(self.root, self.source, "second", date="2026-09-03", text="认识新朋友", story="college")
        story = self.read(self.stories)["stories"][0]
        self.assertEqual(story["title"], "我的大学生活")
        self.assertEqual(story["line"], 1200)
        self.assertEqual([chapter["photo"] for chapter in story["chapters"]], ["first", "second"])
        self.assertEqual(story["chapters"][0], {"photo": "first", "date": "2026-09-01", "text": "报到第一天", "caption": "第一张照片"})
        photo = self.read(self.photos)["photos"][1]
        self.assertEqual(photo["title"], "初入大学")
        self.assertEqual(photo["date"], "2026-09-01")
        self.assertEqual(photo["text"], "报到第一天")

    def test_adding_story_does_not_move_existing_implicit_thread(self):
        data = self.read(self.stories)
        data["stories"] = [{"id": "old", "title": "Old", "chapters": [{"photo": "original"}]}]
        self.write_catalogs(self.read(self.photos), data)
        IMPORTER.add_photo(self.root, self.source, "new", story="new-story", story_title="New")
        stories = self.read(self.stories)["stories"]
        self.assertEqual(stories[0]["line"], 1200)
        self.assertEqual(stories[1]["line"], 1201)

    def test_new_library_backs_up_exact_catalogs_and_keeps_old_assets(self):
        folder = self.dist / "assets/photos"
        folder.mkdir(parents=True)
        old_asset = folder / "original.jpg"
        old_asset.write_bytes(b"original image")
        original_photos, original_stories = self.photos.read_bytes(), self.stories.read_bytes()
        result = IMPORTER._import_photo(self.root, self.source, "mine", new_library=True, story="college", story_title="我的大学生活")
        backup = result["backup"]
        self.assertTrue(backup.is_dir())

        self.assertEqual((backup / "photos.json").read_bytes(), original_photos)
        self.assertEqual((backup / "stories.json").read_bytes(), original_stories)
        self.assertEqual([photo["id"] for photo in self.read(self.photos)["photos"]], ["mine"])
        self.assertEqual(self.read(self.stories)["journal"], [])
        self.assertEqual(old_asset.read_bytes(), b"original image")
        again = IMPORTER._import_photo(self.root, self.source, "next", new_library=True)
        self.assertNotEqual(backup, again["backup"])
        self.assertTrue(backup.is_dir())

    def test_new_library_can_start_without_existing_catalogs(self):
        self.photos.unlink()
        self.stories.unlink()
        self.dist.rmdir()
        result = IMPORTER._import_photo(self.root, self.source, new_library=True)
        self.assertIsNone(result["backup"])
        self.assertEqual(len(self.read(self.photos)["photos"]), 1)
        self.assertEqual(self.read(self.stories), {"journal": [], "stories": []})

    def test_null_optional_fields_and_numeric_references_remain_compatible(self):
        photo = {"id": "106", "src": "assets/photos/106.jpg"}
        for field in ("title", "description", "photographer", "date", "text", "category", "source_page", "source_url"):
            photo[field] = None
        chapter = {"photo": 106, "date": None, "text": None, "caption": None, "credit": None}
        self.write_catalogs({"photos": [photo]}, {"journal": None, "stories": [{"id": "old", "title": "Old", "line": 100.0, "chapters": [chapter]}]})
        IMPORTER.add_photo(self.root, self.source, "mine", description=None, photographer=None, title=None, story="old")
        self.assertEqual(self.read(self.photos)["photos"][0], photo)
        self.assertIsNone(self.read(self.stories)["journal"])
        self.assertEqual(self.read(self.stories)["stories"][0]["chapters"][0], chapter)

    def test_source_metadata_types_match_browser_validation(self):
        for field in ("category", "source_page", "source_url"):
            with self.subTest(field=field):
                data = self.read(self.photos)
                data["photos"][0][field] = []
                self.write_catalogs(data, self.read(self.stories))
                before = self.snapshot()
                with self.assertRaisesRegex(ValueError, f"{field} must be text"):
                    IMPORTER.add_photo(self.root, self.source, "mine")
                self.assert_unchanged(before)
                data["photos"][0].pop(field)
                self.write_catalogs(data, self.read(self.stories))

    def test_validation_errors_make_no_changes_even_for_new_library(self):
        invalid_image = self.area / "broken.png"
        invalid_image.write_bytes(b"not an image")
        cases = [
            {"source": invalid_image, "new_library": True},
            {"photo_id": "../escape", "new_library": True},
            {"story": "new-story", "new_library": True},
            {"story": "line-1", "story_title": "Reserved", "new_library": True},
            {"line": 2400, "story": "new", "story_title": "New", "new_library": True},
            {"line": -1, "story": "new", "story_title": "New"},
            {"line": True, "story": "new", "story_title": "New"},
            {"caption": "Forgot the story"},
            {"photo_id": "original"},
        ]
        for options in cases:
            with self.subTest(options=options):
                before = self.snapshot()
                source = options.pop("source", self.source)
                with self.assertRaises(ValueError):
                    IMPORTER.add_photo(self.root, source, **options)
                self.assert_unchanged(before)
        self.assertFalse((self.root / "work").exists())

    def test_ninth_chapter_is_rejected_before_copy_or_catalog_write(self):
        data = {"journal": [], "stories": [{"id": "full", "title": "Full", "line": 0, "chapters": [{"photo": "original"}] * 8}]}
        self.write_catalogs(self.read(self.photos), data)
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "1–8"):
            IMPORTER.add_photo(self.root, self.source, "ninth", story="full")
        self.assert_unchanged(before)

    def test_existing_story_conflicts_unknown_photos_and_bad_metadata_are_rejected(self):
        base = {"id": "old", "title": "Old", "line": 10, "chapters": [{"photo": "original"}]}
        cases = [
            [base, {**base, "id": "other"}],
            [base, {**base, "line": 12}],
            [{**base, "chapters": [{"photo": "missing"}]}],
            [{**base, "chapters": []}],
            [{**base, "chapters": [{"photo": "original", "date": []}]}],
        ]
        for stories in cases:
            with self.subTest(stories=stories):
                self.write_catalogs(self.read(self.photos), {"stories": stories})
                before = self.snapshot()
                with self.assertRaises(ValueError):
                    IMPORTER.add_photo(self.root, self.source, "mine")
                self.assert_unchanged(before)

    def test_requested_line_collision_is_rejected_without_changes(self):
        self.write_catalogs(self.read(self.photos), {"stories": [{"id": "old", "title": "Old", "line": 20, "chapters": [{"photo": "original"}]}]})
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "occupied line"):
            IMPORTER.add_photo(self.root, self.source, "new", story="new", story_title="New", line=20)
        self.assert_unchanged(before)

    def test_second_catalog_commit_failure_restores_both_catalogs_and_photo(self):
        for new_library in (False, True):
            with self.subTest(new_library=new_library):
                before = self.snapshot()
                actual_replace = IMPORTER.os.replace
                failed = False

                def fail_second_catalog(source, destination):
                    nonlocal failed
                    if Path(destination) == self.stories and not failed:
                        failed = True
                        raise OSError("simulated full disk")
                    return actual_replace(source, destination)

                with patch.object(IMPORTER.os, "replace", side_effect=fail_second_catalog):
                    with self.assertRaisesRegex(OSError, "simulated full disk"):
                        IMPORTER.add_photo(self.root, self.source, "mine", new_library=new_library, story="college", story_title="College")
                self.assertTrue(failed)
                self.assert_unchanged(before)
                self.assertFalse((self.root / "work").exists())
                self.assertFalse((self.dist / "assets").exists())

    def test_copy_failure_leaves_no_catalog_changes_or_partial_photo(self):
        before = self.snapshot()
        with patch.object(IMPORTER.shutil, "copyfileobj", side_effect=OSError("simulated read error")):
            with self.assertRaisesRegex(OSError, "simulated read error"):
                IMPORTER.add_photo(self.root, self.source, "mine", new_library=True)
        self.assert_unchanged(before)
        self.assertFalse((self.dist / "assets").exists())

    def test_backup_write_failure_restores_unchanged_library(self):
        before = self.snapshot()
        actual_stage = IMPORTER._stage_bytes

        def fail_backup(destination, content):
            if "library-backups" in destination.parts and destination.name == "stories.json":
                raise OSError("simulated backup error")
            return actual_stage(destination, content)

        with patch.object(IMPORTER, "_stage_bytes", side_effect=fail_backup):
            with self.assertRaisesRegex(OSError, "simulated backup error"):
                IMPORTER.add_photo(self.root, self.source, "mine", new_library=True)
        self.assert_unchanged(before)
        self.assertFalse((self.root / "work").exists())

    def test_existing_lock_is_preserved_without_guessing_whether_it_is_stale(self):
        lock = self.root / ".photo-import.lock"
        lock.write_text("unknown prior importer\n", encoding="utf-8")
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "Another photo import is running"):
            IMPORTER.add_photo(self.root, self.source, "mine")
        self.assert_unchanged(before)
        self.assertEqual(lock.read_text(encoding="utf-8"), "unknown prior importer\n")

    def test_parallel_import_is_rejected_then_retry_preserves_both_records(self):
        ready, release = self.area / "locked", self.area / "release"
        code = """
import importlib.util
from pathlib import Path
import sys
import time
spec = importlib.util.spec_from_file_location('importer', sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
original = module._import_photo_locked
def blocked(*args, **kwargs):
    Path(sys.argv[4]).write_text('locked', encoding='utf-8')
    deadline = time.monotonic() + 10
    while not Path(sys.argv[5]).exists():
        if time.monotonic() >= deadline:
            raise RuntimeError('test barrier timeout')
        time.sleep(.01)
    return original(*args, **kwargs)
module._import_photo_locked = blocked
module.add_photo(Path(sys.argv[2]), Path(sys.argv[3]), 'first')
"""
        process = subprocess.Popen([sys.executable, "-B", "-c", code, str(SCRIPT), str(self.root), str(self.source), str(ready), str(release)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        try:
            deadline = time.monotonic() + 5
            while not ready.exists() and process.poll() is None and time.monotonic() < deadline:
                time.sleep(.01)
            self.assertTrue(ready.exists(), "first importer did not reach the locked transaction")
            self.assertTrue((self.root / ".photo-import.lock").is_file())
            with self.assertRaisesRegex(ValueError, "Another photo import is running"):
                IMPORTER.add_photo(self.root, self.source, "second")
            self.assertEqual([photo["id"] for photo in self.read(self.photos)["photos"]], ["original"])
            release.write_text("continue", encoding="utf-8")
            stdout, stderr = process.communicate(timeout=10)
            self.assertEqual(process.returncode, 0, stdout + stderr)
            self.assertFalse((self.root / ".photo-import.lock").exists())
            self.assertEqual([photo["id"] for photo in self.read(self.photos)["photos"]], ["original", "first"])
            IMPORTER.add_photo(self.root, self.source, "second")
            self.assertEqual([photo["id"] for photo in self.read(self.photos)["photos"]], ["original", "first", "second"])
            self.assertFalse((self.root / ".photo-import.lock").exists())
        finally:
            release.write_text("continue", encoding="utf-8")
            if process.poll() is None:
                process.terminate()
            process.communicate(timeout=10)

    def test_cli_works_in_temporary_project_and_prints_id_and_backup(self):
        script = self.root / "scripts/add-photo.py"
        script.parent.mkdir()
        shutil.copyfile(SCRIPT, script)
        result = subprocess.run([sys.executable, str(script), str(self.source), "--new-library", "--story", "college", "--story-title", "我的大学生活", "--title", "初入大学", "--date", "2026-09-01", "--text", "新的开始"], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Added summer-day:", result.stdout)
        self.assertIn("Previous catalogs backed up to:", result.stdout)
        self.assertEqual(self.read(self.stories)["stories"][0]["title"], "我的大学生活")


if __name__ == "__main__":
    unittest.main()
