"""Collect the old site's public registration pages into a private replay directory."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import gzip
from hashlib import sha256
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


def list_url(estate, year, page):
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
                month="",
            )
        )
    )


def detail_url(ref, year):
    require(re.fullmatch("[A-Za-z0-9]+", ref), "invalid detail reference")
    return ORIGIN + "/tran_prop_detail.php?" + urlencode(dict(ref=ref, year=year))


def parse_page(raw, estate, year, page):
    soup = BeautifulSoup(raw.decode("utf-8"), "lxml")

    def selected(name):
        el = soup.select_one(f"select[name={name}] option[selected]")
        return el.get("value") if el else None

    name = soup.select_one("input[name=bname]")
    require(
        name
        and compact(name.get("value", "")) == compact(estate["bname"])
        and selected("dcode") == estate["dcode"]
        and selected("year") == str(year),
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--cache", type=Path)
    options = parser.parse_args()
    root = options.root
    root.mkdir(exist_ok=True, parents=True)
    capture = Capture(root)
    latest = datetime.now(timezone.utc).astimezone(ZoneInfo("Asia/Hong_Kong")).year
    probes = {x["slug"]: x for x in ROSTER}
    require(len(probes) == 62, "incomplete roster")

    def page_for(estate, year, page):
        raw = capture.fetch(
            f"lists/{estate['slug']}/{year}/{page}", list_url(estate, year, page)
        )
        return parse_page(raw, estate, year, page)

    discovery = capture.fetch("years", list_url(probes["bellagio"], "", 1))
    options_year = BeautifulSoup(discovery.decode("utf-8"), "lxml").select(
        "select[name=year] option[value]"
    )
    offered = sorted(
        {
            int(o["value"])
            for o in options_year
            if re.fullmatch(r"\d{4}", o["value"]) and 2021 <= int(o["value"]) <= latest
        }
    )
    require(
        offered and offered[-1] >= latest - 1, "missing current source year options"
    )
    latest = offered[-1]
    years, _, sample = page_for(probes["bellagio"], latest, 1)
    require(years == offered, "inconsistent year options")
    probe_year = latest
    if not sample and len(years) > 1:
        probe_year = years[-2]
        _, _, sample = page_for(probes["bellagio"], probe_year, 1)
    require(sample, "Bellagio detail probe empty across recent years")
    page_for(probes["hoi-wan-toi"], latest, 1)
    ref = sample[0]["ref"]
    raw = capture.fetch(f"details/{probe_year}/{ref}", detail_url(ref, probe_year))
    require(
        "文件日期" in raw.decode("utf-8") and "登記編號" in raw.decode("utf-8"),
        "failed detail probe",
    )
    print("Source preflight passed. Available years:", years, flush=True)
    selected = years if options.full else [y for y in years if y >= latest - 1]
    require(latest in selected, "current year missing")

    def scan(estate):
        by_year = {}
        for year in selected:
            seen = set()
            page = 1
            last = 1
            combined = []
            while page <= last:
                available, final, rows = page_for(estate, year, page)
                require(
                    available == years
                    and (page == 1 or final == last)
                    and final <= 500,
                    "pagination drift",
                )
                last = final
                require(page == last or len(rows) == 20, "incomplete nonterminal page")
                for row in rows:
                    require(
                        row["ref"] not in seen, "duplicate source row between pages"
                    )
                    seen.add(row["ref"])
                combined.extend(rows)
                page += 1
            by_year[year] = combined
        print(estate["slug"], sum(map(len, by_year.values())), flush=True)
        return estate["slug"], by_year

    with ThreadPoolExecutor(max_workers=2) as pool:
        lists = dict(pool.map(scan, ROSTER))
    cache = (
        json.loads(options.cache.read_text("utf-8"))
        if options.cache and options.cache.exists()
        else {}
    )
    refs = {}
    for slug, by_year in lists.items():
        for year, rows in by_year.items():
            for row in rows:
                key = str(year) + "/" + row["ref"]
                fingerprint = sha256(
                    json.dumps(row, ensure_ascii=False, sort_keys=True).encode()
                ).hexdigest()
                require(
                    key not in refs or refs[key] == fingerprint,
                    "conflicting source list rows for " + key,
                )
                refs[key] = fingerprint
    (root / "index.json").write_text(
        json.dumps(
            {"years": years, "checked": selected, "lists": lists, "fingerprints": refs},
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    def detail(key):
        year, ref = key.split("/")
        return len(capture.fetch("details/" + key, detail_url(ref, year)))

    requested = [k for k, v in refs.items() if options.full or cache.get(k) != v]
    print("Reading", len(requested), "detail pages", flush=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        for index, _ in enumerate(pool.map(detail, requested), 1):
            if index % 500 == 0:
                print("Verified detail responses", index, flush=True)
    (root / "complete.json").write_text(
        json.dumps(
            {
                "at": datetime.now(ZoneInfo("Asia/Hong_Kong")).isoformat(),
                "estates": len(lists),
                "full": options.full,
                "details": len(requested),
            }
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
