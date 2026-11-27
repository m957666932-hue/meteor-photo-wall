"""Real filesystem and HTTP checks; all photo writes stay in isolated fixtures."""
import base64
import http.client
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import local_import
from local_import import ImportProblem, LocalLibrary, PHOTO_TOOL
from serve import create_server, NoCache


PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=")


class Fixture(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="undertow-browser-test-"))
        (self.root / "dist/assets/photos").mkdir(parents=True)
        self.photos = {"photos": [{"id": "old", "src": "assets/photos/old.jpg", "photographer": "Original credit"}]}
        self.stories = {"journal": [{"date": "Original", "text": "Keep exact original"}], "stories": []}
        self.write_catalogs()
        self.library = LocalLibrary(self.root)

    def tearDown(self):
        # Validate the exact recursive-cleanup target before removing fixtures.
        target, temporary = self.root.resolve(), Path(tempfile.gettempdir()).resolve()
        self.assertEqual(target.parent, temporary)
        self.assertTrue(target.name.startswith("undertow-browser-test-"))
        shutil.rmtree(target)

    def write_catalogs(self):
        for name, value in [("photos.json", self.photos), ("stories.json", self.stories)]:
            (self.root / "dist" / name).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def payload(self, names=("初次相遇.png", "旅行.png"), story_id=None):
        state = self.library.status()
        return {"revision": state["revision"], "newLibrary": state["newLibrary"],
                "story": {"id": story_id, "title": "我们的故事"},
                "photos": [{"name": name, "type": "image/png", "data": base64.b64encode(PNG).decode(),
                            "title": name.removesuffix(".png"), "date": f"2026-01-0{i + 1}", "text": f"章节{i + 1}"}
                           for i, name in enumerate(names)]}

    def current(self, name):
        return json.loads((self.root / "dist" / name).read_text(encoding="utf-8"))


class BatchImportTests(Fixture):
    def test_first_import_backs_up_exact_catalogs_and_preserves_order(self):
        originals = {name: (self.root / "dist" / name).read_bytes() for name in ("photos.json", "stories.json")}
        state = self.library.status()
        self.assertTrue(state["canImport"])
        self.assertTrue(state["newLibrary"])
        self.assertEqual(state["photoCount"], 0)
        result = self.library.import_batch(self.payload())
        photos, stories = self.current("photos.json"), self.current("stories.json")
        self.assertEqual(result["count"], 2)
        self.assertEqual([p["title"] for p in photos["photos"]], ["初次相遇", "旅行"])
        self.assertEqual([c["photo"] for c in stories["stories"][0]["chapters"]], [p["id"] for p in photos["photos"]])
        self.assertEqual(stories["stories"][0]["line"], 1200)
        self.assertEqual(stories["stories"][0]["chapters"][1]["text"], "章节2")
        self.assertEqual(stories["journal"], [])
        for photo in photos["photos"]:
            self.assertEqual((self.root / "dist" / photo["src"]).read_bytes(), PNG)
            self.assertEqual(photo["photographer"], "")
        backups = list((self.root / "work/library-backups").glob("browser-*"))
        self.assertEqual(len(backups), 1)
        for name, data in originals.items():
            self.assertEqual((backups[0] / name).read_bytes(), data)
        self.assertFalse(list((self.root / "work").glob(".browser-import-*")))

    def test_appending_keeps_existing_story_sequence_and_never_overwrites_photos(self):
        result = self.library.import_batch(self.payload(("相遇.png",)))
        initial = self.current("photos.json")["photos"][0]
        before = (self.root / "dist" / initial["src"]).read_bytes()
        state = self.library.status()
        self.assertFalse(state["newLibrary"])
        self.assertEqual(state["stories"][0]["count"], 1)
        self.library.import_batch(self.payload(("第二章.png",), result["storyId"]))
        stories = self.current("stories.json")["stories"]
        self.assertEqual(len(stories), 1)
        self.assertEqual(stories[0]["chapters"][0]["photo"], initial["id"])
        self.assertEqual(stories[0]["chapters"][1]["caption"], "第二章")
        self.assertEqual((self.root / "dist" / initial["src"]).read_bytes(), before)

    def test_bad_last_photo_does_not_install_any_part_of_batch(self):
        request = self.payload()
        request["photos"][-1]["data"] = base64.b64encode(b"Not a PNG").decode()
        original = (self.root / "dist/photos.json").read_bytes()
        with self.assertRaises(ImportProblem):
            self.library.import_batch(request)
        self.assertEqual((self.root / "dist/photos.json").read_bytes(), original)
        self.assertEqual(list((self.root / "dist/assets/photos").iterdir()), [])
        self.assertFalse((self.root / ".photo-import.lock").exists())

    def test_stale_revision_or_second_import_lock_rejects_without_writes(self):
        request = self.payload()
        self.library.import_batch(request)
        before = (self.root / "dist/photos.json").read_bytes()
        with self.assertRaises(ImportProblem) as stale:
            self.library.import_batch(request)
        self.assertEqual(stale.exception.status, 409)
        with PHOTO_TOOL._project_lock(self.root):
            with self.assertRaises(ImportProblem) as locked:
                self.library.import_batch(self.payload(("新照片.png",)))
        self.assertEqual(locked.exception.status, 409)
        self.assertEqual((self.root / "dist/photos.json").read_bytes(), before)

    def test_story_limit_and_total_photo_limit_are_checked_before_copy(self):
        result = self.library.import_batch(self.payload(tuple(f"{i}.png" for i in range(8))))
        before = (self.root / "dist/photos.json").read_bytes()
        with self.assertRaises(ImportProblem):
            self.library.import_batch(self.payload(("超出.png",), result["storyId"]))
        with patch.object(local_import, "MAX_PHOTOS", 8):
            with self.assertRaises(ImportProblem):
                self.library.import_batch(self.payload(("新故事.png",)))
        self.assertEqual((self.root / "dist/photos.json").read_bytes(), before)

    def test_partial_missing_library_is_not_silently_reset(self):
        self.photos["photos"].append({"id": "present", "src": "assets/photos/present.png"})
        (self.root / "dist/assets/photos/present.png").write_bytes(PNG)
        self.write_catalogs()
        state = self.library.status()
        self.assertFalse(state["canImport"])
        self.assertFalse(state["newLibrary"])
        with self.assertRaises(ImportProblem):
            self.library.import_batch(self.payload())
        self.assertEqual(len(self.current("photos.json")["photos"]), 2)

    def test_json_commit_failure_rolls_back_catalog_and_copied_images(self):
        originals = {p: (self.root / "dist" / p).read_bytes() for p in ("photos.json", "stories.json")}
        actual_replace = os.replace
        target = self.root / "dist/stories.json"
        fired = False
        def replace(source, destination):
            nonlocal fired
            if Path(destination) == target and not fired:
                fired = True
                raise OSError("Simulated interrupted second catalog commit")
            return actual_replace(source, destination)
        with patch.object(local_import.os, "replace", side_effect=replace):
            with self.assertRaises(OSError):
                self.library.import_batch(self.payload())
        self.assertTrue(fired)
        for name, data in originals.items():
            self.assertEqual((self.root / "dist" / name).read_bytes(), data)
        self.assertEqual(list((self.root / "dist/assets/photos").iterdir()), [])
        self.assertFalse((self.root / ".photo-import.lock").exists())

    def test_post_commit_cleanup_lock_does_not_report_failure_after_saving(self):
        original_unlink = Path.unlink
        locked = []

        def unlink(path, *args, **kwargs):
            if path.parent == self.root / "dist" and path.name.startswith(".") and ".import-" in path.name and path.exists():
                locked.append(path)
                raise PermissionError("Simulated Windows cleanup lock")
            return original_unlink(path, *args, **kwargs)

        with patch.object(Path, "unlink", unlink):
            result = self.library.import_batch(self.payload())
        self.assertTrue(locked)
        self.assertEqual(result["count"], 2)
        self.assertEqual(len(self.current("photos.json")["photos"]), 2)
        self.assertEqual(len(self.current("stories.json")["stories"][0]["chapters"]), 2)
        self.assertFalse((self.root / ".photo-import.lock").exists())
        self.assertFalse(list((self.root / "work").glob(".browser-import-*")))


class ImportHTTPTests(Fixture):
    def setUp(self):
        super().setUp()
        self.logging = patch.object(NoCache, "log_message", lambda *args: None)
        self.logging.start()
        self.server = create_server(self.root, 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_port
        self.host = f"127.0.0.1:{self.port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.logging.stop()
        super().tearDown()

    def request(self, method="GET", path="/api/library", body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        data = json.loads(response.read())
        result = response.status, data, dict(response.getheaders())
        connection.close()
        return result

    def post(self, payload, **overrides):
        state = self.request()[1]
        headers = {"Origin": f"http://{self.host}", "X-Undertow-Token": state["token"], "Content-Type": "application/json"}
        headers.update(overrides)
        return self.request("POST", "/api/photos", json.dumps(payload), **headers)

    def test_same_origin_request_imports_and_metadata_stays_local(self):
        status, state, headers = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store, must-revalidate")
        self.assertNotIn("Access-Control-Allow-Origin", headers)
        request = self.payload()
        request["revision"] = state["revision"]
        status, result, _ = self.post(request)
        self.assertEqual(status, 201)
        self.assertEqual(result["count"], 2)
        self.assertEqual(set(result), {"count", "storyId", "storyTitle"})

    def test_write_authentication_host_and_cross_origin_checks(self):
        request = self.payload()
        for headers in [{"Origin": "http://evil.example"}, {"Origin": "null"}, {"X-Undertow-Token": "bad"},
                        {"Sec-Fetch-Site": "cross-site"}, {"Host": f"evil.example:{self.port}"}, {"X-Undertow-Token": "ÿ"}]:
            self.assertEqual(self.post(request, **headers)[0], 403)
        self.assertEqual(self.request(**{"Host": f"evil.example:{self.port}"})[0], 403)
        self.assertEqual(self.request("POST", "/api/photos", "{}")[0], 403)
        self.assertEqual(self.current("photos.json"), self.photos)

    def test_size_content_type_and_invalid_format_are_rejected(self):
        request = self.payload()
        self.assertEqual(self.post(request, **{"Content-Type": "text/plain"})[0], 415)
        with patch("serve.MAX_BODY", 2):
            self.assertEqual(self.post(request)[0], 413)
        request["photos"][0]["type"] = []
        self.assertEqual(self.post(request)[0], 400)
        request = self.payload()
        request["photos"][0]["data"] = "not base64"
        self.assertEqual(self.post(request)[0], 400)
        self.assertEqual(self.current("photos.json"), self.photos)


if __name__ == "__main__":
    unittest.main()
