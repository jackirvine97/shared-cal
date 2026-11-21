"""Attachment storage.

Only the local-disk backend exists for now. In AWS this becomes an S3 backend behind the same
interface (see infra/PLAN.md), with downloads served via short-lived presigned URLs.
"""

import uuid
from pathlib import Path
from typing import BinaryIO, Protocol


class FileTooLargeError(Exception):
    pass


class Storage(Protocol):
    def save(self, fileobj: BinaryIO, max_bytes: int) -> tuple[str, int]:
        """Persist a file stream, returning (storage_key, size_in_bytes)."""
        ...

    def path_for(self, key: str) -> Path: ...

    def delete(self, key: str) -> None: ...


class LocalStorage:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)

    def save(self, fileobj: BinaryIO, max_bytes: int) -> tuple[str, int]:
        key = uuid.uuid4().hex
        dest = self.path_for(key)
        size = 0
        with dest.open("wb") as out:
            while chunk := fileobj.read(1024 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    out.close()
                    dest.unlink(missing_ok=True)
                    raise FileTooLargeError
                out.write(chunk)
        return key, size

    def path_for(self, key: str) -> Path:
        if not key.isalnum():
            raise ValueError("invalid storage key")
        return self.root / key

    def delete(self, key: str) -> None:
        self.path_for(key).unlink(missing_ok=True)
