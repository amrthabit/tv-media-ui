#!/usr/bin/env python3
# LABEL: scrub-tool. Replace private values in this repo with tags like <IP-3fa91c>, and keep the
# real values in a map OUTSIDE the repo, so they can be put back or given new defaults.
#   scrub.py scan              list what would change (no files touched)
#   scrub.py apply             replace values with tags, write the map
#   scrub.py restore           put the real values back (private copy)
#   scrub.py check             final sweep: every pattern, exit 1 if anything is left
#   scrub.py fill              ask for each tag's value (anyone, no map needed); then restore --mine
#   scrub.py list              show tag -> real value -> public default
#   scrub.py set TAG VALUE     change a tag's public default (used by restore --default)
# The map lives at $SCRUB_MAP or ~/.config/tv-media-ui/scrub.json. Never commit it.
import hashlib, json, os, re, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MAP = os.environ.get("SCRUB_MAP", os.path.expanduser("~/.config/tv-media-ui/scrub.json"))
SKIP_DIRS = {".git", "node_modules", "dist"}
SKIP_FILES = {"scrub.py", "scrub.json"}

# LABEL: scrub-private-words: the names and machine names are NOT in this file (it ships public). They
# live in PRIVATE (outside the repo) as {"NAME": [...], "HOST": [...]}; without that file they are not checked.
PRIVATE = os.environ.get("SCRUB_PRIVATE", os.path.expanduser("~/.config/tv-media-ui/private-words.json"))
def word_rx(words):
    return r"\b(?:" + "|".join(map(re.escape, words)) + r")\b" if words else None
_private = json.load(open(PRIVATE)) if os.path.exists(PRIVATE) else {}

# kind -> regex. Add a pattern here to catch a new kind of private value.
PATTERNS = {
    "IP": r"\b(?:\d{1,3}\.){3}\d{1,3}\b",
    "EMAIL": r"[\w.+-]+@[\w-]+\.[\w.]+",
}
for _kind in ("HOST", "NAME"):
    if _private.get(_kind):
        PATTERNS[_kind] = word_rx(_private[_kind])
# Public defaults: RFC 5737 documentation addresses and neutral names.
DEFAULTS = {"IP": "192.0.2.10", "EMAIL": "you@example.com", "HOST": "nas", "NAME": "owner"}

def tag_for(kind, value):
    return f"<{kind}-{hashlib.sha256(value.encode()).hexdigest()[:6]}>"

def files():
    for d, dirs, names in os.walk(ROOT):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for n in names:
            p = os.path.join(d, n)
            if n in SKIP_FILES or os.path.getsize(p) > 2_000_000:
                continue
            try:
                with open(p, encoding="utf-8") as f:
                    yield p, f.read()
            except (UnicodeDecodeError, OSError):
                continue

def load():
    return json.load(open(MAP)) if os.path.exists(MAP) else {}

def save(m):
    os.makedirs(os.path.dirname(MAP), exist_ok=True)
    json.dump(m, open(MAP, "w"), indent=1, sort_keys=True)

def scan():
    hits = {}
    for p, text in files():
        for kind, rx in PATTERNS.items():
            for v in set(re.findall(rx, text)):
                hits.setdefault((kind, v), []).append(os.path.relpath(p, ROOT))
    return hits

def apply():
    m = load()
    for (kind, v), where in sorted(scan().items()):
        tag = tag_for(kind, v)
        m[tag] = {"kind": kind, "value": v, "default": DEFAULTS[kind]}
        n = 0
        for p, text in files():
            if v in text and os.path.relpath(p, ROOT) in where:
                new = re.sub(re.escape(v), tag, text) if kind != "NAME" else re.sub(rf"\b{re.escape(v)}\b", tag, text)
                if new != text:
                    open(p, "w", encoding="utf-8").write(new)
                    n += 1
        print(f"{tag}  {kind}  {n} files")
    save(m)
    print(f"# map: {MAP} ({len(m)} tags)")

def restore(use_default=False):
    m = load()
    for tag, e in m.items():
        val = e["default"] if use_default else e["value"]
        for p, text in files():
            if tag in text:
                open(p, "w", encoding="utf-8").write(text.replace(tag, val))
    print(f"# restored {len(m)} tags ({'defaults' if use_default else 'real values'})")

MINE = os.environ.get("SCRUB_MINE", os.path.expanduser("~/.config/tv-media-ui/my-values.json"))
HINT = {"IP": "an IP address, e.g. 192.168.1.20 (the machine that runs the TV app's backend)",
        "HOST": "a machine name, e.g. nas or media-box",
        "EMAIL": "an email address", "NAME": "a name to show in place of the owner's"}

def fill():
    """LABEL: scrub-fill: ask for each tag's value here; saved on this machine only, never in the repo."""
    where = {}
    for p, t in files():
        for tag in set(m.group(0) for m in re.finditer(r"<(?:IP|HOST|EMAIL|NAME)-[0-9a-f]{6}>", t)):
            where.setdefault(tag, []).append(os.path.relpath(p, ROOT))
    mine = json.load(open(MINE)) if os.path.exists(MINE) else {}
    for tag in sorted(where):
        kind = tag[1:tag.index("-")]
        print(f"\n{tag} is {HINT[kind]}\n  used in: {', '.join(sorted(where[tag]))}")
        v = input(f"  value (Enter = keep '{mine.get(tag, 'public default')}'): ").strip()
        if v:
            mine[tag] = v
    os.makedirs(os.path.dirname(MINE), exist_ok=True)
    json.dump(mine, open(MINE, "w"), indent=1, sort_keys=True)
    print(f"\n# saved {len(mine)} values to {MINE}. Next: scrub.py restore --mine")

def restore_mine():
    mine = json.load(open(MINE)) if os.path.exists(MINE) else {}
    pub = {t: e["default"] for t, e in load().items()}   # map defaults, when this machine has the map
    n = 0
    for p, text in files():
        new = re.sub(r"<(IP|HOST|EMAIL|NAME)-[0-9a-f]{6}>", lambda m: mine.get(m.group(0), pub.get(m.group(0), DEFAULTS[m.group(1)])), text)
        if new != text:
            open(p, "w", encoding="utf-8").write(new)
            n += 1
    print(f"# restored with your values in {n} files ({len(mine)} set, rest public defaults)")

def set_default(tag, value):
    m = load()
    if tag not in m:
        sys.exit(f"no tag {tag}")
    old = m[tag]["default"]
    m[tag]["default"] = value
    save(m)
    print(f"# {tag}: default {old} -> {value} (applied by restore --default)")

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "scan"
    if cmd == "scan":
        for (kind, v), where in sorted(scan().items()):
            print(f"{kind:6} {v}  in {len(where)} files: {where[0]}{' ...' if len(where) > 1 else ''}")
    elif cmd == "apply":
        apply()
    elif cmd == "restore":
        if "--mine" in sys.argv: restore_mine()
        else: restore(use_default="--default" in sys.argv)
    elif cmd == "fill":
        fill()
    elif cmd == "list":
        for tag, e in sorted(load().items()):
            print(f"{tag}  {e['kind']}  real={e['value']}  default={e['default']}")
    elif cmd == "check":
        # LABEL: scrub-final: the last sweep before sharing. Broader than apply: names, paths, keys, dictated quotes.
        FINAL = {**PATTERNS, "home-path": r"(?<![.\w])/home/\w+",
                 "secret": r"(?i)api[_-]?key|password\b|secret\s*=|BEGIN [A-Z ]*PRIVATE|token\s*[:=]\s*[\"'][^\"']{6,}",
                 "key-shape": r"AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{20,}|xox[baprs]-",
                 "quote": r"(?<!data-)(?:(?i:\bowner\b)|<NAME-[0-9a-f]{6}>)[^\n]{0,40}?\""}  # any owner note still holding a direct quote
        left = 0  # LABEL: scrub-final-count
        RISKY_FILES = (".p12", ".pem", ".key", ".mobileprovision", ".env", ".db", ".sqlite")  # signing, keys, local data
        for p, _ in files():
            if p.endswith(RISKY_FILES):
                left += 1
                print(f"file      {os.path.relpath(p, ROOT)}  a file type that must not ship")
        ALLOW_CODE = ['"pbar"', '"pageup"', '"\\uEC1A"', 'so "now"', 'method: "POST"', 'kind === "move"', "owner's path", 'types "start"']
        for p, text in files():
            for kind, rx in FINAL.items():
                for m in re.finditer(rx, text):
                    if any(a in text[m.start():m.end() + 30] for a in ALLOW_CODE):
                        continue
                    # the copyright line (owner's choice, LICENSE.md and README) is the one name allowed to ship
                    if "Copyright (c) 2026 Amr Thabit" in text[text.rfind("\n", 0, m.start()) + 1:(text.find("\n", m.end()) + 1 or len(text))]:
                        continue   # a code string or the word "owner's" near a quote, not an owner quote
                    left += 1
                    line = text.count("\n", 0, m.start()) + 1
                    print(f"{kind:9} {os.path.relpath(p, ROOT)}:{line}  {m.group(0)[:40]}")
        print(f"# final check: {left} left" + ("" if left == 0 else " (review each, then fix or tag)"))
        sys.exit(1 if left else 0)
    elif cmd == "set" and len(sys.argv) == 4:
        set_default(sys.argv[2], sys.argv[3])
    else:
        print(__doc__)
