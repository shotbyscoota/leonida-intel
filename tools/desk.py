"""Desk helper for Leonida Intel: see what the site already has, list new scanner leads, record what the owner
tested in game, and add checked cards. It keeps each content file's exact format, so a diff shows only real changes.

Run from the repo root:
  python tools/desk.py find stash bag              search map spots, desk cards, reject rules and the scanner ledger
  python tools/desk.py leads --since 2026-11-27    scanner findings first seen since that day that have no desk card
  python tools/desk.py test-place ID [ID ...] [--note "why"] [--clear-note] [--clip URL]
  python tools/desk.py test-intel ID [--works yes|no] [--input ... --unlock ... --saves yes|no --trophies yes|no] [--note ...]
  python tools/desk.py add batch.json              batch = {"entries": [...], "rejected": [...], "places": [...]} (any of them)
Every command that writes takes --dry-run, --platform (default PS5: the owner plays and streams on PS5),
--version (default: the newest row in content/patches.json) and --on (default: today).
After a write: node tools/update-feed.mjs --check, node tools/build-map.mjs, node tools/audit-map.mjs (must be 0/0).
"""
import argparse, datetime as dt, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INTEL, PLACES = ROOT / "content" / "intel.json", ROOT / "content" / "map" / "places.json"
PATCHES, LEDGER = ROOT / "content" / "patches.json", ROOT / "data" / "scan-state.json"
CATS = ["official", "patch", "cheat", "glitch", "secret"]                 # same as tools/lib/intel.mjs
STATUSES = ["Official", "Tested", "Reported", "Patched", "Unverified"]
PLACE_CATS = ["weapon", "vehicle", "secret", "meditation", "money", "mission", "landmark", "service"]
PRECISION = ["spot", "mapped", "near", "area", "region"]
CAPS = {"title": 220, "publisher": 60, "evidence": 500, "note": 300}      # the site cuts text past these


# ---- exact file formats. Checked on every read: if a file's format ever changes, stop instead of rewriting every line.
def dump_intel(d):
    return json.dumps(d, indent=2, ensure_ascii=False).replace("\n", "\r\n") + "\r\n"


def dump_places(d):
    return json.dumps(d, indent=1, ensure_ascii=True).replace("\n", "\r\n")   # no newline at the end


def load(path, dump):
    raw = path.read_bytes().decode("utf-8")
    d = json.loads(raw)
    if dump(d) != raw:
        sys.exit(f"{path.name}: its layout changed (line endings or indent); update desk.py before writing to it")
    return d


def save(path, d, dump, dry):
    if dry:
        print(f"(dry run: {path.name} not written)")
        return
    path.write_bytes(dump(d).encode("utf-8"))
    print("wrote", path.relative_to(ROOT).as_posix())


def title_key(t=""):   # close to titleKey() in tools/lib/intel.mjs
    t = re.sub(r"^(guide|feature|news|review|video|opinion|poll|preview|interview)\s*:\s*", "", str(t).strip(), flags=re.I)
    return re.sub(r"[^a-z0-9]+", " ", t.lower().replace("&", "and")).strip()[:80]


def latest_version():
    rows = json.loads(PATCHES.read_text(encoding="utf-8"))["patches"]
    return next((r["version"] for r in rows if r.get("version")), "")


def too_long(obj, label):
    return [f"{label}.{k} is {len(obj[k])} chars (cap {c})" for k, c in CAPS.items() if len(str(obj.get(k, ""))) > c]


# ---- find / leads
def cmd_find(a):
    words = [w.lower() for w in a.words]
    hit = lambda *parts: all(w in " ".join(str(p) for p in parts).lower() for w in words)
    places, intel = json.loads(PLACES.read_text(encoding="utf-8")), json.loads(INTEL.read_text(encoding="utf-8"))
    ledger = json.loads(LEDGER.read_text(encoding="utf-8"))["items"].values()
    n = 0
    for p in places["places"]:
        if hit(p["id"], p["name"], p.get("area", ""), p.get("summary", "")):
            n += 1; print(f"map   {p['id']:<34} {p['status']:<10} {p['cat']:<8} {p['name']}")
    for e in intel["entries"]:
        if hit(e.get("id", ""), e["title"], e.get("publisher", "")):
            n += 1; print(f"desk  {e.get('id', ''):<34} {e['status']:<10} {e['cat']:<8} {e['title'][:90]}")
    for r in intel["rejected"]:
        if hit(r.get("title", ""), r.get("url", ""), r.get("publisher", "")):
            n += 1; print(f"reject {(r.get('title') or r.get('url') or r.get('publisher'))[:100]}  ({r['why'][:60]})")
    for v in ledger:
        if hit(v["title"], v.get("publisher", "")):
            n += 1; print(f"scan  {v['cat']:<8} {v['status']:<10} {v['title'][:90]} | {v.get('publisher', '')}")
    print(n, "match(es)")


def cmd_leads(a):
    intel = json.loads(INTEL.read_text(encoding="utf-8"))
    desk_urls = {e.get("url") for e in intel["entries"]}
    desk_keys = {title_key(e["title"]) for e in intel["entries"]}
    cats = set(a.cat.split(",")) if a.cat else None
    rows = [v for v in json.loads(LEDGER.read_text(encoding="utf-8"))["items"].values()
            if v.get("firstSeen", "") >= a.since and v["url"] not in desk_urls and v.get("tkey") not in desk_keys
            and (not cats or v["cat"] in cats)]
    rows.sort(key=lambda v: (v["cat"], v["status"], v.get("date", "")))
    for v in rows:
        line = f"[{v['cat']}/{v['status']}] {v['title']} | {v.get('publisher', '')} | {v.get('date', '')[:10]}"
        print(line + (f"\n    {v['url']}" if a.urls else ""))
    print(len(rows), "lead(s) first seen since", a.since)


# ---- record what the owner tested
def checked_block(a):
    c = {"on": a.on, "version": a.version, "platform": a.platform}
    if getattr(a, "clip", None):
        c["clip"] = a.clip
    return c


def cmd_test_place(a):
    d = load(PLACES, dump_places)
    by_id = {p["id"]: p for p in d["places"]}
    missing = [i for i in a.ids if i not in by_id]
    if missing:
        sys.exit(f"no map spot with id {missing}; try: python tools/desk.py find <words>")
    for i in a.ids:
        p = by_id[i]
        p["status"], p["checked"] = "Tested", checked_block(a)
        if a.note:
            p["statusNote"] = a.note
        elif a.clear_note:
            p.pop("statusNote", None)
        elif p.get("statusNote"):
            print(f"  {i}: kept its old statusNote (pass --note or --clear-note if it no longer fits): {p['statusNote']}")
        print(f"Tested  {i}  ({p['name']})  {a.on}, {a.platform}, v{a.version}")
    d["updated"] = a.on
    save(PLACES, d, dump_places, a.dry_run)


def cmd_test_intel(a):
    d = load(INTEL, dump_intel)
    e = next((e for e in d["entries"] if e.get("id") == a.id), None)
    if not e:
        sys.exit(f"no desk card with id {a.id!r}. A scanner headline must first become a desk card: put it in a batch file "
                 "and run: python tools/desk.py add batch.json")
    e["status"], e["platform"], e["version"] = "Tested", a.platform, a.version
    e["tested"] = checked_block(a)
    e["lastChecked"] = a.on + "T23:59:00Z"
    if e["cat"] == "glitch":
        if a.works is None and "glitch" not in e:
            sys.exit("a Tested glitch needs --works yes (still works on the latest update) or --works no (patched)")
        if a.works is not None:
            e["glitch"] = {"reproducesOnLatest": a.works == "yes"}
    if e["cat"] == "cheat" and "cheat" not in e:
        if not (a.input and a.unlock and a.saves and a.trophies):
            sys.exit("a Tested cheat needs --input, --unlock, --saves yes|no and --trophies yes|no")
        e["cheat"] = {"input": a.input, "unlock": a.unlock, "affectsSaves": a.saves == "yes",
                      "affectsAchievements": a.trophies == "yes"}
    if a.note:
        e["note"] = a.note
    problems = too_long(e, a.id)
    if problems:
        sys.exit("; ".join(problems))
    shown = "Patched (no longer works)" if e.get("glitch", {}).get("reproducesOnLatest") is False else "Tested"
    print(f"{shown}  {a.id}  {a.on}, {a.platform}, v{a.version}")
    save(INTEL, d, dump_intel, a.dry_run)


# ---- add checked cards from a batch file
def check_entry(e, have):
    p = [f"missing {k}" for k in ("id", "cat", "status", "title", "url") if not e.get(k)]
    if e.get("id") in have: p.append("id already used")
    if e.get("cat") not in CATS: p.append(f"cat must be one of {CATS}")
    if e.get("status") not in STATUSES: p.append(f"status must be one of {STATUSES}")
    if e.get("status") == "Tested":
        if not all(e.get("tested", {}).get(k) for k in ("on", "version", "platform")): p.append("Tested needs tested.on/version/platform")
        if e.get("cat") == "glitch" and not isinstance(e.get("glitch", {}).get("reproducesOnLatest"), bool): p.append("Tested glitch needs glitch.reproducesOnLatest")
    return p + too_long(e, "entry")


def check_place(p, have, regions):
    q = [f"missing {k}" for k in ("id", "name", "cat", "status", "summary", "sources") if not p.get(k)]
    if "region" not in p: q.append("missing region (one of the region ids, or null when it sits outside the six regions, like Capri)")
    if p.get("id") in have: q.append("id already used")
    if p.get("cat") not in PLACE_CATS: q.append(f"cat must be one of {PLACE_CATS}")
    if p.get("region") is not None and p.get("region") not in regions: q.append(f"region must be one of {sorted(regions)} or null")
    if p.get("status") not in STATUSES: q.append(f"status must be one of {STATUSES}")
    if p.get("pos") is not None:
        ok = isinstance(p["pos"], list) and len(p["pos"]) == 2 and all(isinstance(v, (int, float)) and 0 <= v <= 1024 for v in p["pos"])
        if not ok: q.append("pos must be null or [x, y] in 0..1024")
        if p.get("precision") not in PRECISION: q.append(f"precision must be one of {PRECISION}")
        if p.get("precision") in ("mapped", "near") and not p.get("mapRef"): q.append("mapped/near needs mapRef {id, name}")
        if p.get("precision") == "spot" and p.get("status") not in ("Tested", "Official"): q.append("spot is only for Tested or Official")
    for s in p.get("sources", []):
        if not all(s.get(k) for k in ("publisher", "url", "read")): q.append("every source needs publisher, url, read")
    if p.get("status") == "Tested" and not all(p.get("checked", {}).get(k) for k in ("on", "version", "platform")):
        q.append("Tested needs checked.on/version/platform")
    return q


def cmd_add(a):
    batch = json.loads(Path(a.file).read_text(encoding="utf-8"))
    problems = []
    if batch.get("entries") or batch.get("rejected"):
        d = load(INTEL, dump_intel)
        have = {e.get("id") for e in d["entries"]}
        for e in batch.get("entries", []):
            problems += [f"entry {e.get('id')}: {x}" for x in check_entry(e, have)]
            have.add(e.get("id"))
        have_r = {title_key(r.get("title", "")) for r in d["rejected"] if r.get("title")}
        new_r = []
        for r in batch.get("rejected", []):
            if not (r.get("title") or r.get("url") or r.get("publisher")) or not r.get("why"):
                problems.append(f"reject {r}: needs a title, url or publisher, and a why")
            elif not r.get("title") or title_key(r["title"]) not in have_r:
                new_r.append({**r, "checked": r.get("checked") or a.on})
        if not problems:
            d["entries"] = batch.get("entries", []) + d["entries"]        # newest desk cards first
            d["rejected"] += new_r
            print(f"intel: +{len(batch.get('entries', []))} desk card(s), +{len(new_r)} reject rule(s)")
            save(INTEL, d, dump_intel, a.dry_run)
    if batch.get("places"):
        d = load(PLACES, dump_places)
        have, regions = {p["id"] for p in d["places"]}, {r["id"] for r in d["regions"]}
        bad = []
        for p in batch["places"]:
            bad += [f"place {p.get('id')}: {x}" for x in check_place(p, have, regions)]
            have.add(p.get("id"))
        problems += bad
        if not bad and not problems:
            d["places"] += batch["places"]
            d["updated"] = a.on
            print(f"map: +{len(batch['places'])} spot(s)")
            save(PLACES, d, dump_places, a.dry_run)
    if problems:
        sys.exit("nothing written:\n  " + "\n  ".join(problems))


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    today = dt.date.today().isoformat()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def writer(name):
        s = sub.add_parser(name)
        s.add_argument("--platform", default="PS5")
        s.add_argument("--version", default=latest_version())
        s.add_argument("--on", default=today)
        s.add_argument("--dry-run", action="store_true")
        return s

    s = sub.add_parser("find"); s.add_argument("words", nargs="+"); s.set_defaults(fn=cmd_find)
    s = sub.add_parser("leads"); s.add_argument("--since", default=today); s.add_argument("--cat", default="")
    s.add_argument("--urls", action="store_true"); s.set_defaults(fn=cmd_leads)
    s = writer("test-place"); s.add_argument("ids", nargs="+"); s.add_argument("--note"); s.add_argument("--clear-note", action="store_true")
    s.add_argument("--clip"); s.set_defaults(fn=cmd_test_place)
    s = writer("test-intel"); s.add_argument("id"); s.add_argument("--works", choices=["yes", "no"]); s.add_argument("--note")
    s.add_argument("--clip"); s.add_argument("--input"); s.add_argument("--unlock")
    s.add_argument("--saves", choices=["yes", "no"]); s.add_argument("--trophies", choices=["yes", "no"]); s.set_defaults(fn=cmd_test_intel)
    s = writer("add"); s.add_argument("file"); s.set_defaults(fn=cmd_add)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
