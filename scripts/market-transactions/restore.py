"""Resume only verified HTTPS responses captured during today's collection window."""

from datetime import datetime
from pathlib import Path
import re
import sys
import tarfile
from zoneinfo import ZoneInfo


def restore(archive, root):
    zone = ZoneInfo("Asia/Hong_Kong")
    today = datetime.now(zone).date()
    count = 0
    with tarfile.open(archive) as bundle:
        for item in bundle:
            name = item.name.removeprefix("./")
            if not re.fullmatch(
                r"(?:lists/[a-z0-9-]+/\d{4}-\d{2}/\d+|details/\d{4}/[A-Za-z0-9]+)\.html\.gz",
                name,
            ):
                continue
            if (
                not item.isfile()
                or item.size > 2_100_000
                or datetime.fromtimestamp(item.mtime, zone).date() != today
            ):
                continue
            destination = root / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(bundle.extractfile(item).read())
            count += 1
    if not count:
        raise ValueError("No same-day source pages in checkpoint")
    print("Restored", count, "source pages from", today)


if __name__ == "__main__":
    restore(Path(sys.argv[1]), Path(sys.argv[2]))
