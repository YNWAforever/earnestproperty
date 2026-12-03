"""Build a public snapshot from a completed capture and the last published version."""

import argparse
from datetime import date
import gzip
import json
from pathlib import Path
import re

from bs4 import BeautifulSoup
from collect import ROSTER, compact, estate_match, require


def nullable(value):
    value = " ".join((value or "").split())
    return None if value in ("", "-", "--", "—", "–", "N/A") else value


def match(pattern, value):
    result = re.search(pattern, value or "", re.I)
    return result.group(1) if result else None


def number(value, pattern):
    value = nullable(value)
    if value is None:
        return None
    result = re.fullmatch(pattern, value)
    require(result, "unexpected numeric format: " + value)
    parsed = float(result.group(1).replace(",", ""))
    require(parsed > 0, "nonpositive source value")
    return int(parsed) if parsed.is_integer() else parsed


def agree(left, right):
    require(
        left is None or right is None or left == right,
        "list and detail values disagree",
    )
    return left if left is not None else right


def parse_detail(raw, item, estate):
    soup = BeautifulSoup(raw.decode("utf-8"), "lxml")
    labels = {
        "登記日期",
        "文件日期",
        "登記編號",
        "註冊性質",
        "地區",
        "地址",
        "售價",
        "建築(呎)",
        "呎價",
        "入伙年份",
    }
    fields = {}
    english = ""
    for cell in soup.select("td:not([colspan])"):
        if cell.find("td"):
            continue
        label = cell.get_text(strip=True)
        if label not in labels:
            continue
        sibling = cell.find_next_sibling("td")
        require(
            sibling and label not in fields,
            "incomplete/duplicate detail field " + label,
        )
        pieces = [" ".join(s.split()) for s in sibling.stripped_strings]
        if label == "地址" and len(pieces) > 1:
            english = pieces[0]
        fields[label] = nullable(
            pieces[-1] if label == "地址" and pieces else " ".join(pieces)
        )
    require(fields.keys() == labels, "detail page missing fields")
    day, address_list, floor, unit, area, price, psf = item["values"]
    address = fields["地址"] or ""
    list_match = estate_match(estate, address_list)
    detail_match = estate_match(estate, address) or estate_match(estate, english)
    if not list_match and not detail_match:
        other = {
            "long-beach-gardens": "海韻花園",
            "rhine-garden": "海濤花園",
            "napa": "名賢居",
        }.get(estate["slug"])
        require(
            other and compact(other) in compact(address_list + " " + address),
            f"unresolved estate membership {estate['slug']}/{item['year']}/{item['ref']}",
        )
        return None
    require(
        detail_match
        and fields["地區"]
        == {"NTM": "屯門", "NTW": "荃灣", "KCS": "長沙灣"}[estate["dcode"]],
        "detail estate or district mismatch",
    )
    require(
        fields["登記日期"] == date.fromisoformat(day).isoformat()
        and fields["文件日期"]
        and fields["註冊性質"],
        "transaction dates or nature missing",
    )
    detail_day = date.fromisoformat(fields["文件日期"]).isoformat()
    combined = address_list + " " + address
    phase_number = match(r"第(\d+)[A-Z]?期", combined)
    phase = f"第{int(phase_number):02d}期" if phase_number else None
    if estate["slug"] == "mun-ming-shan":
        phase = match(r"(滿庭|名庭|山庭)", combined)
    # The approved tower facet uses the numeric tower; the complete source address
    # retains suffixes. A range (e.g. BLK 1-20) cannot identify a single tower.
    tower_number = match(r"第(\d+)[A-Z]?座", combined) or match(
        r"\b(?:TWR|BLK|BLOCK|TOWER)\s+0*(\d+)[A-Z]?\b(?![-/])", english
    )
    tower = f"第{int(tower_number):02d}座" if tower_number else None
    if not tower and ("洋房" in combined or re.search(r"\b(?:HSE|HOUSE)\b", english)):
        tower = "洋房"
    house = match(r"\b(H\d+)\s*室", address) or match(r"洋房\s*(H\d+)\b", combined)
    digits = r"([\d,]+(?:\.\d+)?)"
    psf_value = agree(
        number(psf, "@" + digits),
        number(fields["呎價"], r"\$" + digits + r"平方呎(?:\s*\((?:建築|實用)\))?"),
    )
    return dict(
        ref=item["ref"],
        yearFilter=item["year"],
        registrationDate=day,
        instrumentDate=detail_day,
        registrationNo=fields["登記編號"],
        nature=fields["註冊性質"],
        phase=phase,
        tower=tower,
        houseId=house,
        floor=nullable(floor),
        unit=nullable(unit),
        address=fields["地址"],
        district=fields["地區"],
        considerationMillion=agree(
            number(price, digits),
            number(fields["售價"], digits + r"\s*百萬(?:\s*按揭計算)?"),
        ),
        grossAreaSqft=agree(number(area, digits), number(fields["建築(呎)"], digits)),
        pricePerSqft=psf_value,
        psfBasis=match(r"\((建築|實用)\)", fields["呎價"]) if psf_value else None,
        completionYear=number(fields["入伙年份"], r"(\d{4})")
        if re.fullmatch(r"\d{4}", fields["入伙年份"] or "")
        else None,
    )


def read(path):
    return json.loads(path.read_text("utf-8"))


def write(path, value):
    path.write_text(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )


def key(row):
    return str(row["yearFilter"]) + "/" + row["ref"]


def reconcile(root, previous, previous_state):
    stamp = read(root / "complete.json")
    index = read(root / "index.json")
    catalog = {e["slug"]: e for e in ROSTER}
    require(
        set(catalog) == set(index["lists"]) == {e["slug"] for e in previous["estates"]}
        and set(previous["rowsByEstate"]).issubset(catalog)
        and stamp["estates"] == 62,
        "incomplete estate coverage",
    )
    owners = {}
    public = previous
    state = {slug: dict(entries) for slug, entries in previous_state.items()}
    report = {}
    all_missing = []
    for estate in public["estates"]:
        slug = estate["slug"]
        old = {key(r): r for r in public["rowsByEstate"].get(slug, [])}
        require(
            len(old) == estate["rowCount"], "baseline estate count mismatch for " + slug
        )
        new = {}
        rejected = 0
        require(
            set(map(int, index["lists"][slug])) == set(index["checked"])
            and index["checked"],
            "incomplete year coverage for " + slug,
        )
        for year, items in index["lists"][slug].items():
            for item in items:
                ref = year + "/" + item["ref"]
                path = root / ("details/" + ref + ".html.gz")
                cached = previous_state.get(slug, {}).get(ref)
                if path.exists():
                    try:
                        row = parse_detail(
                            gzip.decompress(path.read_bytes()), item, catalog[slug]
                        )
                    except Exception as exc:
                        raise ValueError(f"{slug}/{ref}: {exc}") from exc
                else:
                    require(
                        cached == index["fingerprints"][ref],
                        "missing detail verification " + slug + "/" + ref,
                    )
                    row = old.get(ref)
                if (
                    row
                    and ref in old
                    and nullable(old[ref]["address"]) == row["address"]
                ):
                    row["address"] = old[ref]["address"]
                state.setdefault(slug, {})[ref] = index["fingerprints"][ref]
                if row is None:
                    rejected += 1
                    continue
                require(
                    ref not in owners or owners[ref] == slug,
                    "cross-estate registration " + ref,
                )
                owners[ref] = slug
                new[ref] = row
        missing = [
            r for r in old if r not in new and old[r]["yearFilter"] in index["checked"]
        ]
        all_missing.extend((slug, ref) for ref in missing)
        added = len(new.keys() - old.keys())
        changed = sum(new[r] != old[r] for r in new.keys() & old.keys())
        merged = {**old, **new}
        rows = sorted(
            merged.values(),
            key=lambda r: (r["registrationDate"], r["instrumentDate"]),
            reverse=True,
        )
        public["rowsByEstate"][slug] = rows
        if added or changed:
            estate.update(
                asOf=stamp["at"],
                registrationThrough=rows[0]["registrationDate"],
                rowCount=len(rows),
                status="covered",
                note=None,
            )
        report[slug] = dict(
            added=added,
            changed=changed,
            missing=missing,
            rejected=rejected,
            total=len(rows),
            latest=estate["registrationThrough"],
        )
    write(root / "report.json", report)
    require(
        not all_missing,
        f"{len(all_missing)} previously published registrations missing from scanned years, first: {all_missing[:5]}",
    )
    # Include unscanned history in duplicate checks too.
    seen = set()
    for rows in public["rowsByEstate"].values():
        for r in rows:
            ref = key(r)
            require(ref not in seen, "duplicate registration " + ref)
            seen.add(ref)
    count = public["counts"]
    count["sourceRows"] = len(seen)
    count["mountRows"] = len(public["rowsByEstate"]["mun-ming-shan"])
    count["estates61Rows"] = len(seen) - count["mountRows"]
    count["estatesWithRows"] = sum(bool(rs) for rs in public["rowsByEstate"].values())
    count["filteredEmpty"] = 62 - count["estatesWithRows"]
    public["registrationThrough"] = max(
        e["registrationThrough"] or "" for e in public["estates"]
    )
    write(root / "snapshot.json", public)
    write(root / "state.json", state)
    print(
        "Source rows",
        len(seen),
        "latest",
        public["registrationThrough"],
        "added",
        sum(s["added"] for s in report.values()),
        "changed",
        sum(s["changed"] for s in report.values()),
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("root", type=Path)
    cli.add_argument("baseline", type=Path)
    cli.add_argument("--state", type=Path)
    args = cli.parse_args()
    reconcile(
        args.root,
        read(args.baseline),
        read(args.state) if args.state and args.state.exists() else {},
    )
