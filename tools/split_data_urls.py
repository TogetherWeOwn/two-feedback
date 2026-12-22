"""Move every data: address in a page into files beside it."""
import base64
import hashlib
import re
from pathlib import Path

SUFFIX = {
    "image/webp": "webp", "image/avif": "avif", "image/png": "png", "image/apng": "png", "image/jpeg": "jpg",
    "image/gif": "gif", "image/svg+xml": "svg", "font/woff2": "woff2", "video/mp4": "mp4",
    "video/webm": "webm", "audio/mpeg": "mp3", "audio/mp4": "m4a",
}
DATA = re.compile(r"data:([a-z]+/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)")


def split(html: str, folder: Path) -> str:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "img").mkdir(exist_ok=True)

    def move(found: re.Match[str]) -> str:
        body = base64.b64decode(found[2])
        name = f"img/{hashlib.sha256(body).hexdigest()[:16]}.{SUFFIX[found[1]]}"
        (folder / name).write_bytes(body)
        return name

    return DATA.sub(move, html)
