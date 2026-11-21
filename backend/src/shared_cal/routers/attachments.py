from pathlib import PurePosixPath, PureWindowsPath

from fastapi import APIRouter, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse

from shared_cal.deps import DB, AppSettings, AppStorage, CurrentUser
from shared_cal.models import Attachment
from shared_cal.routers.events import get_event_or_404
from shared_cal.schemas import AttachmentOut
from shared_cal.storage import FileTooLargeError

router = APIRouter(prefix="/api", tags=["attachments"])

# Only types a browser can't execute are shown inline; everything else (HTML, SVG, ...) downloads.
INLINE_SAFE_TYPES = {
    "application/pdf",
    "image/gif",
    "image/heic",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/plain",
}


def _clean_filename(raw: str | None) -> str:
    # Browsers may send full client paths; keep the last component only.
    name = PureWindowsPath(PurePosixPath(raw or "").name).name.strip()
    return (name or "file")[:255]


def _get_or_404(db: DB, attachment_id: int) -> Attachment:
    attachment = db.get(Attachment, attachment_id)
    if attachment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    return attachment


@router.post(
    "/events/{event_id}/attachments",
    response_model=AttachmentOut,
    status_code=status.HTTP_201_CREATED,
)
def upload_attachment(
    event_id: int,
    db: DB,
    storage: AppStorage,
    settings: AppSettings,
    user: CurrentUser,
    file: UploadFile = File(),
) -> Attachment:
    event = get_event_or_404(db, event_id)
    try:
        key, size = storage.save(file.file, settings.max_upload_bytes)
    except FileTooLargeError as exc:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE, f"Files must be under {settings.max_upload_mb} MB"
        ) from exc

    attachment = Attachment(
        event_id=event.id,
        filename=_clean_filename(file.filename),
        content_type=(file.content_type or "application/octet-stream")[:127],
        size_bytes=size,
        storage_key=key,
        uploaded_by_id=user.id,
    )
    db.add(attachment)
    db.commit()
    return attachment


@router.get("/attachments/{attachment_id}")
def download_attachment(
    attachment_id: int, db: DB, storage: AppStorage, _: CurrentUser
) -> FileResponse:
    attachment = _get_or_404(db, attachment_id)
    path = storage.path_for(attachment.storage_key)
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File is missing")
    inline = attachment.content_type in INLINE_SAFE_TYPES
    return FileResponse(
        path,
        media_type=attachment.content_type if inline else "application/octet-stream",
        filename=attachment.filename,
        content_disposition_type="inline" if inline else "attachment",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"},
    )


@router.delete("/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attachment(attachment_id: int, db: DB, storage: AppStorage, _: CurrentUser) -> None:
    attachment = _get_or_404(db, attachment_id)
    key = attachment.storage_key
    db.delete(attachment)
    db.commit()
    storage.delete(key)
