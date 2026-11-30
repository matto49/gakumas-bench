"""换规则重算：照路线重打、走不通时补完、新运行表头沿用旧的。"""
import io
import json

import pytest
import zstandard

from gkbench import algos
from gkbench.problems import list_sets, load_set
from gkbench.rerules import ReplayAlgo, rescore_run
from gkbench.runner import play_episode, read_episodes

SET = next((s for s in ("hif", "hif-live") if s in list_sets()), None)
pytestmark = pytest.mark.skipif(SET is None, reason="缺题集 hif")


@pytest.fixture(scope="module")
def case():
    p, seeds = load_set(SET)[0]
    row = seeds[0]
    ep = play_episode(p, row, algos.make("random"), budget=1.0)
    assert ep["err"] is None and ep["final"]["finished"]
    return p, row, ep


def test_replay_same_route_same_score(case):
    p, row, ep = case
    algo = ReplayAlgo(False, False, "greedy")
    algo.load(ep["route"].split(" "), None)
    again = play_episode(p, row, algo, budget=1.0)
    assert algo.diverged is None
    assert again["route"] == ep["route"] and again["final"]["score"] == ep["final"]["score"]


def test_diverged_route_falls_back(case):
    p, row, ep = case
    algo = ReplayAlgo(False, False, "greedy")
    algo.load(["p99"] + ep["route"].split(" ")[1:], None)
    again = play_episode(p, row, algo, budget=1.0)
    assert algo.diverged == 0
    assert again["err"] is None and again["final"]["finished"]
    assert again["steps"][0]["algo_meta"] == {"rescore_fallback": "greedy"}


def test_short_route_keeps_original_error(case):
    p, row, ep = case
    algo = ReplayAlgo(False, False, "greedy")
    algo.load(ep["route"].split(" ")[:2], "TimeoutError: 超时")
    again = play_episode(p, row, algo, budget=1.0)
    assert algo.diverged is None and len(again["steps"]) == 2
    assert "超时" in again["err"]


def test_rescore_run_writes_new_run(case, tmp_path):
    p, row, ep = case
    src = tmp_path / "src" / "r-old"
    src.mkdir(parents=True)
    ep = dict(ep, run="r-old")
    ep["steps"] = [dict(s, step_ms=123.0, algo_meta={"x": 1}) for s in ep["steps"]]
    info = {"run": "r-old", "set": SET, "kind": "fixed", "label": "old", "algo": "external:random",
            "step_seconds": 1.0, "engine": {"rules_version": 1}, "started": "2026-11-01T00:00:00Z"}
    (src / "run.json").write_text(json.dumps(info))
    with open(src / "episodes.jsonl.zst", "wb") as fh:
        w = io.TextIOWrapper(zstandard.ZstdCompressor().stream_writer(fh), encoding="utf-8")
        w.write(json.dumps(ep) + "\n")
        w.close()
    st = rescore_run(src, tmp_path / "out")
    assert st["replayed"] == 1 and st["diverged"] == 0 and st["same_score"] == 1
    out = next((tmp_path / "out").iterdir())
    new = json.loads((out / "run.json").read_text())
    assert new["rescore"]["from_run"] == "r-old" and new["rescore"]["from_rules"] == 1
    assert new["label"] == "old" and new["started"] == info["started"]
    assert new["engine"]["rules_version"] != 1
    e2 = next(read_episodes(out))
    assert e2["run"] == out.name and e2["steps"][0]["step_ms"] == 123.0 and e2["steps"][0]["algo_meta"] == {"x": 1}
    assert e2["final"]["score"] == ep["final"]["score"]


def test_rescore_refuses_legacy_template(tmp_path):
    src = tmp_path / "r-legacy"
    src.mkdir()
    (src / "run.json").write_text(json.dumps({"run": "r-legacy", "set": SET, "kind": "template"}))
    with pytest.raises(ValueError):
        rescore_run(src, tmp_path / "out")
