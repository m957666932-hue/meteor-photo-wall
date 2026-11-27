"""Import a local photo and optional story chapter. No uploads or image conversion."""
import argparse
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime
import json
import math
import os
from pathlib import Path
import re
import shutil
import sys
from uuid import uuid4


NF = 2400
MAX_CHAPTERS = 8
PHOTO_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]*")
PHOTO_PATH = re.compile(r"assets/photos/[\w./-]+", re.ASCII)
FORMATS = {".jpg", ".jpeg", ".png", ".webp", ".avif"}


def _check_source(source):
    if source.suffix.lower() not in FORMATS or not source.is_file():
        raise ValueError("Supply a local JPEG, PNG, WebP or AVIF file.")
    with source.open("rb") as file:
        header = file.read(64)
    suffix = source.suffix.lower()
    valid = (header.startswith(b"\xff\xd8\xff") if suffix in {".jpg", ".jpeg"}
             else header.startswith(b"\x89PNG\r\n\x1a\n") if suffix == ".png"
             else len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP" if suffix == ".webp"
             else len(header) >= 16 and header[4:8] == b"ftyp" and any(brand in header[8:] for brand in (b"avif", b"avis")))
    if not valid:
        raise ValueError(f"The file header does not match a supported {suffix} image: {source}")
    return source.stat().st_size


def _is_text(value):
    return isinstance(value, str) and bool(value.strip())


def _validate_catalog(photos, stories):
    if not isinstance(photos, dict) or not isinstance(photos.get("photos"), list):
        raise ValueError("photos.json must contain a photos array.")
    if not isinstance(stories, dict) or not isinstance(stories.get("stories"), list):
        raise ValueError("stories.json must contain a stories array.")
    ids = set()
    for photo in photos["photos"]:
        if not isinstance(photo, dict) or not _is_text(photo.get("id")) or photo["id"] in ids:
            raise ValueError("Missing or duplicate photo ID in photos.json.")
        src = photo.get("src")
        if not isinstance(src, str) or not PHOTO_PATH.fullmatch(src) or ".." in src.split("/"):
            raise ValueError(f"Photo {photo['id']}: src must stay under assets/photos/.")
        for field in ("title", "description", "photographer", "date", "text", "category", "source_page", "source_url"):
            if photo.get(field) is not None and not isinstance(photo[field], str):
                raise ValueError(f"Photo {photo['id']}: {field} must be text.")
        ids.add(photo["id"])
    occupied, story_ids, resolved = set(), set(), []
    count = len(stories["stories"])
    for index, story in enumerate(stories["stories"]):
        if not isinstance(story, dict) or not _is_text(story.get("id")) or story["id"] in story_ids:
            raise ValueError("Missing or duplicate story ID in stories.json.")
        sid = story["id"]
        if re.fullmatch(r"line-\d+", sid, re.ASCII):
            raise ValueError(f"Story {sid}: line-N IDs are reserved for generated stories.")
        if not _is_text(story.get("title")):
            raise ValueError(f"Story {sid} needs a title.")
        line = story.get("line")
        if line is None:
            line = min(NF - 1, math.floor((index + .5) * NF / count + .5))
        if isinstance(line, bool) or not isinstance(line, (int, float)) or not math.isfinite(line) or line != int(line) or not 0 <= line < NF or line in occupied:
            raise ValueError(f"Story {sid}: invalid or occupied line {line} (allowed: 0–2399).")
        line = int(line)
        chapters = story.get("chapters")
        if not isinstance(chapters, list) or not 1 <= len(chapters) <= MAX_CHAPTERS:
            raise ValueError(f"Story {sid} must have 1–8 chapters.")
        for chapter in chapters:
            reference = chapter.get("photo") if isinstance(chapter, dict) else None
            if isinstance(reference, (int, float)) and not isinstance(reference, bool):
                reference = str(int(reference)) if math.isfinite(reference) and int(reference) == reference else str(reference)
            if not isinstance(reference, str) or reference not in ids:
                raise ValueError(f"Story {sid} references an unknown photo.")
            for field in ("caption", "credit", "date", "text"):
                if chapter.get(field) is not None and not isinstance(chapter[field], str):
                    raise ValueError(f"Story {sid}: chapter {field} must be text.")
        occupied.add(line)
        story_ids.add(sid)
        resolved.append(line)
    journal = stories.get("journal", [])
    if journal is None:
        journal = []
    if not isinstance(journal, list):
        raise ValueError("journal must be an array of date/text entries.")
    for entry in journal:
        if not isinstance(entry, dict) or any(entry.get(field) is not None and not isinstance(entry[field], str) for field in ("date", "text")):
            raise ValueError("journal must contain objects with text date/text fields.")
    return resolved


def _choose_id(source, photos, dist):
    stem = "" if any(ord(character) > 127 for character in source.stem) else re.sub(r"[^A-Za-z0-9_-]+", "-", source.stem).strip("-_").lower()
    if not stem:
        stem = f"photo-{uuid4().hex[:8]}"
    ids = {photo["id"] for photo in photos}
    candidate, suffix = stem, 2
    while candidate in ids or any((dist / "assets/photos" / f"{candidate}{ext}").exists() for ext in FORMATS):
        candidate = f"{stem}-{suffix}"
        suffix += 1
    return candidate


def _json_bytes(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _make_dirs(path, created):
    missing = []
    while not path.exists():
        missing.append(path)
        path = path.parent
    for directory in reversed(missing):
        directory.mkdir()
        created.append(directory)


def _stage_bytes(destination, content):
    path = destination.with_name(f".{destination.name}.import-{uuid4().hex}.tmp")
    try:
        with path.open("xb") as file:
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


@contextmanager
def _project_lock(root):
    if not root.is_dir():
        raise ValueError(f"Project directory does not exist: {root}")
    lock = root / ".photo-import.lock"
    try:
        handle = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise ValueError(
            f"Another photo import is running, or a previous import left a lock: {lock}. "
            "Wait for it to finish. After a crash, verify no importer is running before removing the lock manually."
        ) from None
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            json.dump({"pid": os.getpid()}, file)
            file.write("\n")
        yield
    finally:
        lock.unlink(missing_ok=True)


def _import_photo(root, source, photo_id=None, description="", photographer="", *,
                  title="", date=None, text=None, story=None, story_title=None,
                  line=None, caption=None, new_library=False):
    root, source = Path(root), Path(source)
    source_size = _check_source(source)
    description = "" if description is None else description
    photographer = "" if photographer is None else photographer
    title = "" if title is None else title
    for name, value in (("description", description), ("photographer", photographer), ("title", title)):
        if not isinstance(value, str):
            raise ValueError(f"{name} must be text.")
    for name, value in (("date", date), ("text", text), ("caption", caption), ("story title", story_title)):
        if value is not None and not isinstance(value, str):
            raise ValueError(f"{name} must be text.")
    if photo_id is not None and (not isinstance(photo_id, str) or not PHOTO_ID.fullmatch(photo_id)):
        raise ValueError("Use letters, numbers, hyphens or underscores for the photo ID.")
    if story is not None and (not _is_text(story) or re.fullmatch(r"line-\d+", story, re.ASCII)):
        raise ValueError("Use a nonempty story ID; line-N IDs are reserved.")
    if story is None and any(value is not None for value in (story_title, line, caption)):
        raise ValueError("--story-title, --line and --caption require --story.")
    if line is not None and (isinstance(line, bool) or not isinstance(line, int) or not 0 <= line < NF):
        raise ValueError("Story line must be an integer from 0 to 2399.")
    if story_title is not None and not _is_text(story_title):
        raise ValueError("Story title cannot be empty.")

    # Cover reading both catalogs through commit/rollback: atomic file replacement
    # alone cannot stop simultaneous imports from overwriting each other's records.
    with _project_lock(root):
        return _import_photo_locked(root, source, source_size, photo_id, description, photographer,
                                    title=title, date=date, text=text, story=story,
                                    story_title=story_title, line=line, caption=caption,
                                    new_library=new_library)


def _import_photo_locked(root, source, source_size, photo_id, description, photographer, *,
                         title, date, text, story, story_title, line, caption, new_library):

    dist = root / "dist"
    manifests = (dist / "photos.json", dist / "stories.json")
    originals = {path: path.read_bytes() if path.exists() else None for path in manifests}
    if new_library:
        photo_data, story_data = {"photos": []}, {"journal": [], "stories": []}
    else:
        if originals[manifests[0]] is None:
            raise ValueError("photos.json is missing; use --new-library to start a personal library.")
        photo_data = json.loads(originals[manifests[0]].decode("utf-8-sig"))
        story_data = json.loads(originals[manifests[1]].decode("utf-8-sig")) if originals[manifests[1]] is not None else {"stories": []}
    resolved = _validate_catalog(photo_data, story_data)
    photo_data, story_data = deepcopy(photo_data), deepcopy(story_data)
    photo_id = photo_id or _choose_id(source, photo_data["photos"], dist)
    if any(photo["id"] == photo_id for photo in photo_data["photos"]):
        raise ValueError(f"Photo ID already exists: {photo_id}")
    relative = f"assets/photos/{photo_id}{source.suffix.lower()}"
    target = dist / relative
    if target.exists():
        raise ValueError(f"File already exists: {target}")
    photo = {"id": photo_id, "src": relative, "description": description, "photographer": photographer}
    for name, value in (("title", title or None), ("date", date), ("text", text)):
        if value is not None:
            photo[name] = value
    photo_data["photos"].append(photo)
    if story is not None:
        entry = next((entry for entry in story_data["stories"] if entry["id"] == story), None)
        if entry is None:
            if story_title is None:
                raise ValueError("A new story needs --story-title.")
            # Adding an authored story must not move existing implicitly placed threads.
            for existing, existing_line in zip(story_data["stories"], resolved):
                existing["line"] = existing_line
            if line is None:
                occupied = set(resolved)
                line = next((candidate for candidate in range(NF // 2, NF) if candidate not in occupied), None)
                if line is None:
                    line = next((candidate for candidate in range(NF // 2) if candidate not in occupied), None)
                if line is None:
                    raise ValueError("All 2400 threads already have authored stories.")
            entry = {"id": story, "title": story_title, "line": line, "chapters": []}
            story_data["stories"].append(entry)
        else:
            if story_title is not None:
                entry["title"] = story_title
            if line is not None:
                entry["line"] = line
        chapter = {"photo": photo_id}
        for name, value in (("date", date), ("text", text), ("caption", caption)):
            if value is not None:
                chapter[name] = value
        entry["chapters"].append(chapter)
    _validate_catalog(photo_data, story_data)

    writes = {manifests[0]: _json_bytes(photo_data)}
    if story is not None or new_library:
        writes[manifests[1]] = _json_bytes(story_data)
    created, staged, rollback, committed = [], {}, {}, []
    backup, installed_photo, recovery_failed = None, False, False
    photo_temp = None
    try:
        _make_dirs(target.parent, created)
        for path, content in writes.items():
            staged[path] = _stage_bytes(path, content)
            if originals[path] is not None:
                rollback[path] = _stage_bytes(path, originals[path])
        photo_temp = target.with_name(f".{target.name}.import-{uuid4().hex}.tmp")
        with source.open("rb") as incoming, photo_temp.open("xb") as outgoing:
            shutil.copyfileobj(incoming, outgoing)
            outgoing.flush()
            os.fsync(outgoing.fileno())
        if new_library and any(content is not None for content in originals.values()):
            backup = root / "work/library-backups" / f"library-{datetime.now():%Y%m%d-%H%M%S}-{uuid4().hex[:8]}"
            _make_dirs(backup, created)
            for path, content in originals.items():
                if content is not None:
                    backup_path = backup / path.name
                    os.replace(_stage_bytes(backup_path, content), backup_path)
        # Reserve the filename exclusively: never replace a photo created by another import.
        with target.open("xb"):
            installed_photo = True
        os.replace(photo_temp, target)
        for path, temporary in staged.items():
            os.replace(temporary, path)
            committed.append(path)
    except BaseException as error:
        failures = []
        for path in reversed(committed):
            try:
                if originals[path] is None:
                    path.unlink(missing_ok=True)
                else:
                    os.replace(rollback[path], path)
            except OSError as rollback_error:
                failures.append(f"{path}: {rollback_error}")
        if installed_photo:
            target.unlink(missing_ok=True)
        if failures:
            recovery_failed = True
            raise RuntimeError("Import failed and catalog rollback needs recovery; retained temporary/backup files: " + "; ".join(failures)) from error
        if backup is not None and backup.exists():
            for path in backup.iterdir():
                path.unlink()
        raise
    finally:
        if not recovery_failed:
            for path in [*staged.values(), *rollback.values(), photo_temp]:
                if path is not None:
                    path.unlink(missing_ok=True)
            for directory in reversed(created):
                try:
                    directory.rmdir()
                except OSError:
                    pass
    return {"id": photo_id, "path": relative, "backup": backup, "size": source_size}


def add_photo(root, source, photo_id=None, description="", photographer="", **options):
    """Keep the original callable interface and return the imported relative path."""
    return _import_photo(root, source, photo_id, description, photographer, **options)["path"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--id", help="Stable photo ID; omitted IDs use a unique filename slug")
    for name in ("title", "description", "photographer"):
        parser.add_argument(f"--{name}", default="")
    for name in ("date", "text", "story", "story-title", "caption"):
        parser.add_argument(f"--{name}")
    parser.add_argument("--line", type=int, help="Authored thread, zero-based 0–2399")
    parser.add_argument("--new-library", action="store_true", help="Back up both catalogs and start a personal photo library")
    args = vars(parser.parse_args())
    source, photo_id = args.pop("file"), args.pop("id")
    try:
        result = _import_photo(Path(__file__).resolve().parents[1], source, photo_id, **args)
        print(f"Added {result['id']}: {result['path']}. The image stays local; no resizing or conversion.")
        if result["backup"] is not None:
            print(f"Previous catalogs backed up to: {result['backup'].resolve()}")
        if result["size"] > 8 * 1024 * 1024:
            print("Large source image: export a copy with a 1600–2400 px long edge before importing many photos. This tool does not compress originals.", file=sys.stderr)
    except (ValueError, OSError, KeyError, RuntimeError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
