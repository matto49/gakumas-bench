"""竞技场编成的统合码（gkbench/codes.py，vendor/GKMSCode）：编了能原样读回、码要短、抄错认得出来。"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

from gkbench import codes

ROOT = Path(__file__).resolve().parent.parent
DOC = {"v": 1, "season": "pvp_rate_config-58", "stage": 1, "mode": "#", "support": 1.88, "params": [2100, 2700, 1200],
       "stamina": 57, "idol": "i_card-hmsz-3-018", "items": ["pitem_02-3-398-1", "pitem_02-3-360-0", None, None],
       "main": [["p_card-02-ido-3_208", 1, {}], ["p_card-02-act-3_187", 1, {}], ["p_card-02-men-3_019", 0, {}], None, None, None],
       "sub": [["p_card-02-act-2_116", 1, {}], None, None, None, None, None]}


def test_a_loadout_comes_back_and_its_code_is_short():
    text = codes.handle({"op": "encode", "doc": DOC})["text"]
    assert text.startswith("GkmscodeC") and text.isascii() and len(text) < 100
    assert codes.handle({"op": "decode", "text": text}) == {"doc": DOC, "note": None}
    link = f"https://gakumas.wiki/contest#c={text}"
    assert codes.handle({"op": "decode", "text": link})["doc"] == DOC


def test_a_season_and_cards_no_dictionary_knows_stay_short():
    new = dict(DOC, season="pvp_rate_config-99", items=["pitem_02-3-999-1", None, None, None],
               main=[["p_card-02-sup-3_999", 1, {}]] + [None] * 5)
    text = codes.handle({"op": "encode", "doc": new})["text"]
    assert len(text) < 100 and codes.handle({"op": "decode", "text": text})["doc"] == new


def test_only_the_pages_loadout_is_coded():
    odd = dict(DOC, main=[["p_card-x" + "y" * 900, 1, {}], ["p_card-z" + "y" * 900, 1, {}]])
    for bad in ({"x": 1}, dict(DOC, support=1.234), dict(DOC, params=[1.5, 2, 3]), odd):
        with pytest.raises(codes.GC.CodeError):
            codes.handle({"op": "encode", "doc": bad})


def test_a_note_travels_with_the_code_and_a_changed_character_is_refused():
    text = codes.handle({"op": "encode", "doc": DOC, "note": "R-rs-abc"})["text"]
    assert codes.handle({"op": "decode", "text": text})["note"] == "R-rs-abc"
    for bad in (text.replace("R-rs-abc", "R-rs-abd"), text[:-1], "GkmscodeAxxxxxxxx", "随便一段字"):
        with pytest.raises(codes.GC.CodeError):
            codes.handle({"op": "decode", "text": bad})


def test_the_process_answers_line_by_line_and_survives_a_bad_line():
    lines = [json.dumps({"rid": 1, "op": "encode", "doc": DOC}), "{", json.dumps({"rid": 3, "op": "decode", "text": "x"}),
             json.dumps({"rid": 4, "op": "nope"})]
    out = subprocess.run([sys.executable, "-B", "-m", "gkbench.codes"], input="\n".join(lines), capture_output=True,
                         text=True, cwd=ROOT, check=True).stdout.splitlines()
    got = [json.loads(x) for x in out]
    assert [g["ok"] for g in got] == [True, False, False, False]
    assert got[2]["user"] is True and "user" not in got[3]
