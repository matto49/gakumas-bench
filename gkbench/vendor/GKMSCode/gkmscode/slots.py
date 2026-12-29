# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Permanent numbers (固定编号) for what the game has announced and no dictionary knows yet.

    python -B -m gkmscode slots add <preview.json> [...]     a number for every idol of a preview file that has none
    python -B -m gkmscode slots settle [--master DIR]        the announced idols the master has by now -> their real ids,
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .ac import CodeError

FILE = "slots.json"
FORMAT = "gkmscode.slots.v1"
RULE = {"n": 4096, "own": 16, "known": 60000, "mine": 62000, "share": 2}
TABLES = ("idol", "card", "custom", "item", "drink", "support", "enchant", "memory")
SHARED = ("card", "item")
CARD_FIELDS = ("produceCardId", "secondProduceCardId")
ITEM_FIELDS = ("beforeProduceItemId", "afterProduceItemId")
UPDATE = "这个码里有这边还没登记的新卡：先更新"


class Slots:
    def __init__(self, doc=None):
        doc = doc or {"format": FORMAT, "slots": []}
        if doc.get("format") != FORMAT:
            raise CodeError(f"固定编号表的格式 {doc.get('format')} 这边读不了")
        self.rows = doc["slots"]
        self.place, self.was = {}, {}
        for n, row in enumerate(self.rows):
            for table, own in row["own"].items():
                for i, ids in enumerate(own):
                    for one in ids:
                        if self.place.setdefault((table, one), (n, i)) != (n, i):
                            raise CodeError(f"固定编号表里 {one} 出现了两次")
                        if one != ids[-1]:
                            self.was[one] = ids[-1]

    def __len__(self):
        return len(self.rows)

    def find(self, table, one):
        return self.place.get((table, one))

    def id_of(self, table, n, i):
        own = self.rows[n]["own"].get(table, []) if n < len(self.rows) else []
        if i >= len(own):
            raise CodeError(UPDATE)
        return own[i][-1]

    def current(self, doc):
        """``doc`` with every temporary id that has a real one by now replaced by it (keys too: a contest card's
        customizes); the same object when there is nothing to replace."""
        if not self.was:
            return doc
        if isinstance(doc, str):
            return self.was.get(doc, doc)
        if isinstance(doc, list):
            return [self.current(x) for x in doc]
        if isinstance(doc, dict):
            return {self.was.get(k, k): self.current(v) for k, v in doc.items()}
        return doc

    def doc(self):
        return {"format": FORMAT, "slots": self.rows}


_LOADED = {}


def load(root=None):
    from . import dictionary
    path = Path(root or dictionary.dict_dir()) / FILE
    try:
        stat = path.stat()
    except OSError:
        return Slots()
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    if key not in _LOADED:
        _LOADED[key] = Slots(json.loads(path.read_text(encoding="utf-8")))
    return _LOADED[key]


def save(slots, root=None):
    from . import dictionary
    Slots(slots.doc())
    path = Path(root or dictionary.dict_dir()) / FILE
    rows = ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in slots.rows)
    path.write_text(f'{{"format": "{FORMAT}", "slots": [\n{rows}\n]}}\n', encoding="utf-8", newline="\n")
    return path


def _plan(row):
    """The master's plan number of an idol row, a mirror's ("ProducePlanType_Plan2") or a decoded one's (3)."""
    p = row.get("planType")
    if isinstance(p, dict):
        return int(p.get("number") or 0)
    m = re.fullmatch(r"ProducePlanType_Plan(\d+)", str(p))
    return int(m[1]) + 1 if m else 0


def number(slots, idol, registry, auditions, extra=None):
    """A number for ``idol`` (an IdolCard row, mirror-shaped or decoded)."""
    like = str(idol.get("produceStepAuditionDifficultyId") or "").replace("p_step_audition_difficulty-", "", 1)
    if like not in registry or not auditions(like):
        like = next((i for i in reversed(registry) if i.startswith(f"i_card-{idol['characterId']}-") and auditions(i)), None)
    own = {"idol": [[idol["id"]]], "card": [[idol[k]] for k in CARD_FIELDS if idol.get(k)] + [[c] for c in extra or ()],
           "item": [[idol[k]] for k in ITEM_FIELDS if idol.get(k)]}
    slots.rows.append({"character": idol["characterId"], "name": idol["name"], "plan": _plan(idol), "like": like, "own": own,
                       **({"extra": dict(extra)} if extra else {})})


def add(doc, slots, registry, auditions):
    """A number for each idol of a preview file (GakumasCLI/tools/preview/) that has none; the new ones' ids."""
    names = {r["id"]: r["name"] for r in doc["tables"].get("ProduceCard", ()) if not r.get("upgradeCount")}
    out = []
    for idol in doc["tables"].get("IdolCard", ()):
        if not slots.find("idol", idol["id"]):
            fields = {idol.get(k) for k in CARD_FIELDS}
            number(slots, idol, registry, auditions,
                   {c: names[c] for c in doc.get("cards", {}).get(idol["id"], ()) if c not in fields})
            out.append(idol["id"])
    if out:
        slots.__init__(slots.doc())
    return out


def settle(slots, idols, cards):
    """The master's own ids for the announced idols it has by now: the same character and card name, then field by
    field, a card no field names by its own name.
    """
    by_id, card_ids = {r["id"]: r for r in idols}, {r["id"] for r in cards}
    done, left, waiting = {}, [], []
    for row in slots.rows:
        own, extra = row["own"], row.get("extra") or {}
        me = own["idol"][0]
        hits = [by_id[me[-1]]] if me[-1] in by_id else [
            r for r in idols if r.get("characterId") == row["character"] and r.get("name") == row["name"]
            and not slots.find("idol", r["id"])]
        if len(hits) != 1:
            (left if hits else waiting).append(f"{me[0]}: {len(hits)} idols of {row['character']} named {row['name']}")
            continue
        hit = hits[0]
        pairs = [(me, hit["id"])]
        for kind, fields in (("card", CARD_FIELDS), ("item", ITEM_FIELDS)):
            now = [hit[k] for k in fields if hit.get(k)]
            named = [ids for ids in own.get(kind, []) if ids[0] not in extra]
            if len(now) == len(named):
                pairs += zip(named, now)
            else:
                left.append(f"{me[0]}: {len(named)} {kind} ids announced, {len(now)} in the master")
        for ids in own.get("card", []):
            if ids[0] in extra and ids[-1] not in card_ids:
                same = {c["id"] for c in cards if c.get("name") == extra[ids[0]] and not c.get("upgradeCount")}
                if len(same) == 1:
                    pairs.append((ids, same.pop()))
                else:
                    left.append(f"{ids[0]}: {len(same)} cards named {extra[ids[0]]}")
        for ids, new in pairs:
            if ids[-1] != new:
                done[ids[-1]] = new
                ids.append(new)
    if done:
        slots.__init__(slots.doc())
    return done, left, waiting


def master_rows(folder, table):
    """A master table's decoded rows, without the rows a preview put there."""
    out = []
    for line in (Path(folder) / f"{table}.jsonl").read_text(encoding="utf-8").splitlines():
        row = json.loads(line) if line.strip() else {}
        if row.get("decoded") and row.get("source") != "preview":
            out.append(row["decoded"])
    return out


def _newest(root=None):
    """(the newest dictionary's idols, whether it holds an idol's auditions)."""
    from . import dictionary
    D = dictionary.load(None, root)
    with_auditions = {int(k.split("|")[0]) for k in D.der.config_of}
    return D.registry["idol"], lambda one: D.index["idol"][one] in with_auditions


def settle_file(master, root=None, log=print, another=()):
    """``dict/slots.json`` brought up to the master in ``master``: the announced idols that are out get their real ids
    (``settle``), and an idol the newest dictionary lacks and nobody announced here gets a number as she is.
    """
    slots, idols = load(root), master_rows(master, "IdolCard")
    done, left, waiting = settle(slots, idols, master_rows(master, "ProduceCard"))
    registry, auditions = _newest(root)
    known = set(registry)
    new = [r for r in idols if r["id"] not in known and not slots.find("idol", r["id"])]
    for text in waiting:
        who = slots.rows[slots.find("idol", text.split(":")[0])[0]]["character"]
        left += [f"{text}, but {r['id']} {r['name']} is new: the same card, or another?" for r in new
                 if r["characterId"] == who and r["id"] not in another]
    if left:
        new = []
    for row in new:
        number(slots, row, registry, auditions)
    if done or new:
        save(slots, root)
    for old, one in done.items():
        log(f"{old} -> {one}")
    for row in new:
        log(f"new {row['id']} {row['name']}")
    for text in waiting:
        log(f"not out yet: {text}")
    for text in left:
        log(f"NOT SETTLED {text}")
    return done, left


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("add")
    a.add_argument("files", nargs="+", type=Path)
    s = sub.add_parser("settle")
    s.add_argument("--master", type=Path, default=Path(__file__).resolve().parents[2] / "GakumasCLI" / "ro" / "master" / "tables")
    s.add_argument("--another", nargs="*", default=(), help="")
    args = ap.parse_args(argv)
    if args.cmd == "settle":
        done, left = settle_file(args.master, another=args.another)
        print(f"settled {len(done)}, not settled {len(left)}")
        return 1 if left else 0
    slots = load()
    for path in args.files:
        for one in add(json.loads(path.read_text(encoding="utf-8")), slots, *_newest()):
            print(f"{slots.find('idol', one)[0]}: {one}")
    save(slots)
    return 0


if __name__ == "__main__":
    sys.exit(main())
