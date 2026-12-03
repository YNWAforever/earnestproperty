"""Collect the old site's public registration pages into a private replay directory."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
import gzip
import json
from pathlib import Path
import re
import threading
import time
import unicodedata
from urllib.parse import urlencode
from zoneinfo import ZoneInfo
import requests

from bs4 import BeautifulSoup

ORIGIN = "https://www.earnestproperty.com.hk"
ROSTER = json.loads(Path(__file__).with_name("estate-searches.json").read_text("utf-8"))


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def text(node):
    return " ".join(node.stripped_strings).replace("\xa0", " ").strip() if node else ""


def compact(value):
    return (
        re.sub(r"[\s.·．\-]", "", unicodedata.normalize("NFKC", value))
        .upper()
        .replace("臺", "台")
        .replace("邨", "村")
    )


def estate_match(estate, address):
    return any(compact(alias) in compact(address) for alias in estate["aliases"])


def list_url(estate, year, page, month):
    return (
        ORIGIN
        + "/tran_prop.php?"
        + urlencode(
            dict(
                page=page if page > 1 else "",
                startwith="",
                isSelect="1" if page > 1 else "",
                dcode=estate["dcode"],
                prop="R",
                bname=estate["bname"],
                searchType="B",
                sizeType="",
                year=year,
                month=month,
            )
        )
    )


def detail_url(ref, year):
    require(re.fullmatch("[A-Za-z0-9]+", ref), "invalid detail reference")
    return ORIGIN + "/tran_prop_detail.php?" + urlencode(dict(ref=ref, year=year))


def parse_page(raw, estate, year, page, month=None):
    soup = BeautifulSoup(raw.decode("utf-8"), "lxml")

    def selected(name):
        el = soup.select_one(f"select[name={name}] option[selected]")
        return el.get("value") if el else None

    name = soup.select_one("input[name=bname]")
    require(
        name
        and compact(name.get("value", "")) == compact(estate["bname"])
        and selected("dcode") == estate["dcode"]
        and selected("year") == str(year)
        and (month is None or selected("month") == str(month)),
        f"ignored search: {estate['slug']}/{year}/{page}",
    )
    years = sorted(
        {
            int(o.get("value"))
            for o in soup.select("select[name=year] option")
            if re.fullmatch(r"\d{4}", o.get("value", "")) and int(o["value"]) >= 2021
        }
    )
    header = soup.select_one("input[name=allbox]")
    require(
        header
        and "登記日期" in text(header.find_parent("tr"))
        and "詳細內容" in text(header.find_parent("tr")),
        "registration table missing",
    )
    table = header.find_parent("table")
    pager = table.select_one("td.stdPrevNext")
    require(
        pager and pager.select_one("b") and "尾頁" in text(pager),
        "incomplete registration pagination",
    )
    links = [
        int(num)
        for a in (pager.select("a") if pager else [])
        for num in re.findall(r'findForm_submit\("page",(\d+)\)', a.get("href", ""))
    ]
    current = int(text(pager.select_one("b"))) if pager and pager.select_one("b") else 1
    require(current == page, "returned wrong page")
    rows = []
    for cell in table.select("input[id^=cbox]"):
        tr = cell.find_parent("tr")
        tds = tr.find_all("td", recursive=False)
        ref = cell["value"]
        require(
            len(tds) == 9 and re.fullmatch("[A-Za-z0-9]+", ref), "unexpected result row"
        )
        a = tr.select_one("a[onclick]")
        require(
            a and f'open_tran_prop_detail("{ref}","{year}")' in a["onclick"],
            "invalid detail link",
        )
        values = [text(td) for td in tds[1:8]]
        require(
            re.fullmatch(r"\d{4}-\d\d-\d\d", values[0]), "registration date missing"
        )
        rows.append(dict(ref=ref, year=year, values=values))
    require(
        len(rows) == len(table.select('a[onclick*="open_tran_prop_detail"]')),
        "unparsed rows",
    )
    require(
        rows
        or current == 1
        and not links
        and ("</html>" in raw.decode("utf-8").lower()),
        "incomplete empty page",
    )
    return years, max([page, *links]), rows


class Capture:
    def __init__(self, directory):
        self.root = directory
        self.lock = threading.Lock()
        self.next_request = 0
        self.local = threading.local()

    def fetch(self, path, url):
        file = self.root / (path + ".html.gz")
        file.parent.mkdir(parents=True, exist_ok=True)
        if file.exists():
            return gzip.decompress(file.read_bytes())
        if not hasattr(self.local, "session"):
            self.local.session = requests.Session()
            self.local.session.headers.update(
                {"User-Agent": "EarnestProperty/1.0 estate market registration sync"}
            )
        for attempt in range(6):
            with self.lock:
                start = max(time.monotonic(), self.next_request)
                self.next_request = start + 1.2
            time.sleep(max(0, start - time.monotonic()))
            try:
                response = self.local.session.get(
                    url, timeout=(15, 30), allow_redirects=False
                )
                response.raise_for_status()
                require(response.status_code == 200, "unexpected source status")
                body = response.content
                require(
                    0 < len(body) <= 2_000_000 and b"</html>" in body.lower(),
                    "source HTML incomplete",
                )
                file.write_bytes(gzip.compress(body, compresslevel=3, mtime=0))
                return body
            except requests.RequestException as exc:
                print(
                    f"Source retry {attempt + 1} for {path}: {type(exc).__name__}",
                    flush=True,
                )
                if attempt == 5:
                    raise
                with self.lock:
                    self.next_request = max(
                        self.next_request, time.monotonic() + min(90, 8 * 2**attempt)
                    )


# The published November archive is the immutable historical baseline. When a new
# date is published, revisit that date to pick up additional same-day registrations.
FIRST_NEW_DATE = date(2026, 11, 20)


def months_between(start, end):
    result = []
    year, month = start.year, start.month
    while (year, month) <= (end.year, end.month):
        result.append(f"{year:04}-{month:02}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return result


def date_window(baseline):
    return max(FIRST_NEW_DATE, date.fromisoformat(baseline["registrationThrough"]))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--baseline", type=Path, required=True)
    options = parser.parse_args()
    root = options.root
    root.mkdir(exist_ok=True, parents=True)
    baseline = json.loads(options.baseline.read_text("utf-8"))
    start = date_window(baseline)
    today = datetime.now(ZoneInfo("Asia/Hong_Kong")).date()
    require(start <= today, "baseline date ahead of Hong Kong today")
    months = months_between(start, today)
    known = {
        (r["yearFilter"], r["ref"])
        for rows in baseline["rowsByEstate"].values()
        for r in rows
    }
    capture = Capture(root)
    print(
        f"Checking {len(ROSTER)} estates from {start} to {today}; {len(known)} existing records",
        flush=True,
    )

    def scan(estate):
        slug = estate["slug"]
        result = {}
        scanned = 0
        for period in months:
            year, month = map(int, period.split("-"))
            page = 1
            last = 1
            seen = set()
            new = []
            while page <= last:
                raw = capture.fetch(
                    f"lists/{slug}/{period}/{page}", list_url(estate, year, page, month)
                )
                _, final, rows = parse_page(raw, estate, year, page, month)
                require(
                    (page == 1 or last == final)
                    and final <= 500
                    and (page == final or len(rows) == 20),
                    f"{slug}: incomplete pagination",
                )
                last = final
                scanned += 1
                for row in rows:
                    day = date.fromisoformat(row["values"][0])
                    ref = row["ref"]
                    require(
                        day.strftime("%Y-%m") == period
                        and day <= today
                        and ref not in seen,
                        f"{slug}: invalid month or duplicate row",
                    )
                    seen.add(ref)
                    if day >= start and (year, ref) not in known:
                        new.append(row)
                page += 1
            result[period] = new
        print(
            slug,
            "pages",
            scanned,
            "candidate registrations",
            sum(map(len, result.values())),
            flush=True,
        )
        return slug, result

    with ThreadPoolExecutor(max_workers=2) as pool:
        lists = dict(pool.map(scan, ROSTER))
    refs = {
        (row["year"], row["ref"])
        for periods in lists.values()
        for rows in periods.values()
        for row in rows
    }
    (root / "index.json").write_text(
        json.dumps(
            dict(start=str(start), end=str(today), months=months, lists=lists),
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    def detail(key):
        year, ref = key
        capture.fetch(f"details/{year}/{ref}", detail_url(ref, year))

    print("Reading", len(refs), "new detail pages", flush=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(detail, sorted(refs)))
    (root / "complete.json").write_text(
        json.dumps(
            dict(
                at=datetime.now(ZoneInfo("Asia/Hong_Kong")).isoformat(),
                estates=len(lists),
                details=len(refs),
            )
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
