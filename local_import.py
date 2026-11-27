"""Bounded browser imports for the loopback-only Undertow preview server."""
import base64
import binascii
from datetime import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
from uuid import uuid4


MAX_BODY = 32 * 1024 * 1024
MAX_FILE = 8 * 1024 * 1024
MAX_PHOTOS = 72
FORMATS = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/avif": ".avif"}
_spec = importlib.util.spec_from_file_location("undertow_photo_tool", Path(__file__).parent / "scripts/add-photo.py")
PHOTO_TOOL = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(PHOTO_TOOL)


class ImportProblem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _inside(path, directory):
    return path.resolve().is_relative_to(directory.resolve()) and path.resolve() != directory.resolve()


def _remove_stage(path, work):
    # These checks must precede recursive cleanup, including on Windows.
    if not _inside(path, work) or not path.name.startswith(".browser-import-"):
        raise RuntimeError("Unsafe photo-import staging directory")
    shutil.rmtree(path)


def _text(value, maximum, label, *, required=False):
    if not isinstance(value, str) or len(value) > maximum or "\x00" in value:
        raise ImportProblem(f"{label}格式不正确，或文字过长。")
    if required and not value.strip():
        raise ImportProblem(f"请填写{label}。")
    return value.strip()


class LocalLibrary:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.dist = self.root / "dist"
        self.token = secrets.token_urlsafe(32)

    def initialize_empty_files(self):
        """Create untracked local catalog and identity files on first launch."""
        defaults = {
            "photos.json": {"photos": []},
            "stories.json": {"journal": [], "stories": []},
            "couple.json": {},
        }
        for name, data in defaults.items():
            try:
                with (self.dist / name).open("x", encoding="utf-8") as stream:
                    json.dump(data, stream)
                    stream.write("\n")
            except FileExistsError:
                pass

    def _snapshot(self):
        paths = [self.dist / "photos.json", self.dist / "stories.json"]
        originals = {p: p.read_bytes() if p.exists() else None for p in paths}
        try:
            photos = json.loads(originals[paths[0]].decode("utf-8-sig")) if originals[paths[0]] is not None else {"photos": []}
            stories = json.loads(originals[paths[1]].decode("utf-8-sig")) if originals[paths[1]] is not None else {"journal": [], "stories": []}
            PHOTO_TOOL._validate_catalog(photos, stories)
        except (ValueError, KeyError, TypeError, UnicodeError) as error:
            raise ImportProblem("当前照片目录格式有误，请先修复目录后再导入。", 409) from error
        digest = hashlib.sha256()
        for data in originals.values():
            digest.update(b"missing" if data is None else str(len(data)).encode() + b":" + data)
        existing = 0
        for photo in photos["photos"]:
            path = self.dist / photo["src"]
            if not _inside(path, self.dist):
                raise ImportProblem("照片路径超出本地相册目录，无法导入。", 409)
            existing += int(path.is_file())
        missing = len(photos["photos"]) - existing
        new_library = existing == 0 and not stories["stories"]
        can_import = missing == 0 or new_library
        status = {"available": True, "revision": digest.hexdigest(), "token": self.token,
                  "photoCount": 0 if new_library else len(photos["photos"]),
                  "canImport": can_import, "newLibrary": new_library,
                  "stories": [{"id": s["id"], "title": s["title"], "count": len(s["chapters"])} for s in stories["stories"]]}
        if not can_import:
            status["message"] = "现有照片库有文件缺失，请先恢复缺失照片，再继续添加。"
        elif new_library:
            status["message"] = "首次导入将启用你的照片库，原目录会自动备份，原图片不会删除。"
        return originals, photos, stories, status

    def status(self):
        return self._snapshot()[3]

    def import_batch(self, payload):
        if not isinstance(payload, dict):
            raise ImportProblem("导入内容格式不正确。")
        entries = payload.get("photos")
        if not isinstance(entries, list) or not 1 <= len(entries) <= PHOTO_TOOL.MAX_CHAPTERS:
            raise ImportProblem("每次请选择1至8张照片。")
        story = payload.get("story")
        if not isinstance(story, dict) or (story.get("id") is not None and not isinstance(story["id"], str)):
            raise ImportProblem("请选择要添加的故事。")
        title = _text(story.get("title", ""), 120, "故事标题", required=story.get("id") is None)
        if not isinstance(payload.get("newLibrary"), bool):
            raise ImportProblem("照片库状态有误，请重新打开导入窗口。")
        work = self.root / "work"
        if not _inside(work, self.root):
            raise ImportProblem("本地工作目录不可用。", 409)
        work.mkdir(exist_ok=True)
        stage = work / f".browser-import-{uuid4().hex}"
        stage.mkdir()
        recovery_failed = False
        try:
            try:
                with PHOTO_TOOL._project_lock(self.root):
                    originals, photos, stories, status = self._snapshot()
                    if payload.get("revision") != status["revision"] or payload["newLibrary"] != status["newLibrary"]:
                        raise ImportProblem("照片库已发生变化，请重新打开导入窗口后重试。", 409)
                    if not status["canImport"]:
                        raise ImportProblem(status["message"], 409)
                    if status["photoCount"] + len(entries) > MAX_PHOTOS:
                        raise ImportProblem("第一版照片库最多保存72张照片，请减少本次选择的照片数量。")
                    target_story = next((s for s in stories["stories"] if s["id"] == story.get("id")), None)
                    if story.get("id") is not None and target_story is None:
                        raise ImportProblem("这个故事已不存在，请重新选择。", 409)
                    if target_story and len(target_story["chapters"]) + len(entries) > PHOTO_TOOL.MAX_CHAPTERS:
                        raise ImportProblem("每条故事最多8张照片，请减少照片或新建故事。")
                    sid = target_story["id"] if target_story else f"story-{uuid4().hex[:12]}"
                    title = target_story["title"] if target_story else title
                    (stage / "dist").mkdir()
                    for path, content in originals.items():
                        if content is not None:
                            (stage / "dist" / path.name).write_bytes(content)
                    incoming = stage / "incoming"
                    incoming.mkdir()
                    imported = []
                    for index, entry in enumerate(entries):
                        if not isinstance(entry, dict):
                            raise ImportProblem(f"第{index + 1}张照片信息有误。")
                        media_type = entry.get("type")
                        suffix = FORMATS.get(media_type) if isinstance(media_type, str) else None
                        data = entry.get("data")
                        if suffix is None or not isinstance(data, str) or len(data) > ((MAX_FILE + 2) // 3) * 4:
                            raise ImportProblem(f"第{index + 1}张照片格式不支持或超过8MB。")
                        try:
                            raw = base64.b64decode(data, validate=True)
                        except (binascii.Error, ValueError) as error:
                            raise ImportProblem(f"第{index + 1}张照片数据不完整，请重新选择。") from error
                        if not raw or len(raw) > MAX_FILE:
                            raise ImportProblem(f"第{index + 1}张照片为空或超过8MB。")
                        name = _text(entry.get("name", "照片"), 255, "照片文件名")
                        fallback = Path(name.replace("\\", "/").rsplit("/", 1)[-1]).stem[:120] or "照片"
                        photo_title = _text(entry.get("title", fallback), 120, "照片标题")
                        date = _text(entry.get("date", ""), 80, "日期")
                        text = _text(entry.get("text", ""), 4000, "故事文字")
                        source = incoming / f"photo-{index}{suffix}"
                        source.write_bytes(raw)
                        try:
                            PHOTO_TOOL._check_source(source)
                        except ValueError as error:
                            raise ImportProblem(f"第{index + 1}张不是有效的JPEG、PNG、WebP或AVIF图片。") from error
                        result = PHOTO_TOOL._import_photo(stage, source, f"photo-{uuid4().hex[:16]}",
                            title=photo_title, date=date, text=text, story=sid,
                            story_title=title if index == 0 and not target_story else None,
                            caption=photo_title, new_library=status["newLibrary"] and index == 0)
                        imported.append(stage / "dist" / result["path"])
                    new_data = {path: (stage / "dist" / path.name).read_bytes() for path in originals}
                    try:
                        self._commit(originals, new_data, imported, stage)
                    except RecoveryProblem:
                        recovery_failed = True
                        raise
                    return {"count": len(imported), "storyId": sid, "storyTitle": title}
            except ValueError as error:
                # The command-line importer uses ValueError for its exclusive lock.
                if "Another photo import" in str(error):
                    raise ImportProblem("另一次导入正在进行，请稍后重试；若此前异常退出，请检查导入锁。", 409) from error
                raise ImportProblem("照片或故事数据未通过校验，请检查后重试。") from error
        finally:
            if not recovery_failed:
                try:
                    _remove_stage(stage, work)
                except OSError:
                    # A temporary Windows file lock must not turn a completed
                    # commit into a misleading failure and duplicate retry.
                    pass

    def _commit(self, originals, new_data, imported, stage):
        target_dir = self.dist / "assets/photos"
        if not _inside(target_dir, self.dist):
            raise ImportProblem("照片保存目录超出相册范围，无法导入。", 409)
        target_dir.mkdir(parents=True, exist_ok=True)
        backup = self.root / "work/library-backups" / f"browser-{datetime.now():%Y%m%d-%H%M%S}-{uuid4().hex[:8]}"
        if not _inside(backup, self.root / "work"):
            raise ImportProblem("备份目录不可用。", 409)
        backup.mkdir(parents=True)
        for original, data in originals.items():
            if data is not None:
                (backup / original.name).write_bytes(data)
        staged, rollback, installed, committed = {}, {}, [], []
        recovery_failed = False
        try:
            for original, data in new_data.items():
                staged[original] = PHOTO_TOOL._stage_bytes(original, data)
                if originals[original] is not None:
                    rollback[original] = PHOTO_TOOL._stage_bytes(original, originals[original])
            for source in imported:
                target = target_dir / source.name
                with target.open("xb") as outgoing:
                    installed.append(target)
                    with source.open("rb") as incoming:
                        shutil.copyfileobj(incoming, outgoing)
                    outgoing.flush()
                    os.fsync(outgoing.fileno())
            for original, temporary in staged.items():
                os.replace(temporary, original)
                committed.append(original)
        except BaseException as error:
            failures = []
            for original in reversed(committed):
                try:
                    if originals[original] is None:
                        original.unlink(missing_ok=True)
                    else:
                        os.replace(rollback[original], original)
                except OSError as failure:
                    failures.append(failure)
            if failures:
                recovery_failed = True
                raise RecoveryProblem("导入中断，已保留恢复备份。请先恢复照片目录，再重新导入。", 500) from error
            for photo in installed:
                photo.unlink(missing_ok=True)
            raise
        finally:
            if not recovery_failed:
                for temporary in [*staged.values(), *rollback.values()]:
                    try:
                        temporary.unlink(missing_ok=True)
                    except OSError:
                        # The catalogs may already be committed. A Windows
                        # cleanup lock must not report a failed save and invite
                        # a duplicate retry; the original backup remains safe.
                        pass


class RecoveryProblem(ImportProblem):
    pass
