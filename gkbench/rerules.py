"""换规则重算：旧考试规则下的运行，按它记下的路线在当前裁判上重打一遍，生成当前规则版本的运行。

GKMS 升级会改考试规则（engine.rules_version），同一条路线在新规则下分数可能不同，排行只拿同一规则版本的成绩比。
重算不重新跑算法，只重放它当时的动作：

- 路线在新规则下每一步都合法：照打，分数以新裁判为准；每步的思考时间、算法说明沿用原记录。
- 走到某一步不合法（新规则下局面变了）：这一步起交给补完算法——看画面的算法用贪心（不看牌序），
  看牌序的算法和理论上限在真局面上搜（policy_search）。补了几局记在 run.json 的 rescore 里。
- 原记录本来就没走完（出错、超时）的局，照样在路线走完处停下，错误原样保留。
- 每局核对牌序指纹（exam_sha）和原记录一致；旧版临时种子的题模板评测不重算。

新运行沿用原运行的表头（算法、参数、提交人、预算、开始和结束时间），只换 engine、加 rescore；
原运行的 run.json 由服务器那边加 superseded_by 指向新运行，排行不再显示旧的那行。

    python -m gkbench.rerules --out DIR RUN_DIR…  [--jobs 8] [--dry]

--dry 只统计每个运行有几局路线走不通，不写文件。
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time
from multiprocessing import Pool
from pathlib import Path

import zstandard

from . import engine, save
from .algos.base import Algorithm, Decision
from .problems import load_set
from .runner import play_episode, read_episodes

SUFFIX_FMT = "-r{rules}"


class Diverged(Exception):
    pass


class ReplayAlgo(Algorithm):
    """照一局记下的路线打；不合法时交给补完算法（fallback="greedy" 或 "search"）。dry=True 时不补，直接停。"""
    name = "rescore"

    def __init__(self, privileged, sees_seed, fallback, dry=False):
        super().__init__()
        self.privileged, self.sees_seed = privileged, sees_seed
        self.fallback, self.dry = fallback, dry
        self.tokens, self.k, self.diverged, self.plan = [], 0, None, []
        self.orig_err = None

    def load(self, tokens, orig_err):
        self.tokens, self.k, self.diverged, self.plan, self.orig_err = tokens, 0, None, [], orig_err

    def decide(self, ctx):
        legal = [tuple(a) for a in ctx.obs["legal"]]
        ltok = [save.token_of(a) for a in legal]
        if self.diverged is None:
            if self.k >= len(self.tokens):
                raise RuntimeError(self.orig_err or "原路线到这里就结束了")
            t = self.tokens[self.k]
            if t in ltok:
                self.k += 1
                return Decision(legal[ltok.index(t)])
            self.diverged = self.k
            if self.dry:
                raise Diverged(self.k)
        return Decision(self._fallback(ctx, legal, ltok), {"rescore_fallback": self.fallback})

    def _fallback(self, ctx, legal, ltok):
        if self.fallback == "search":
            while self.plan:
                t = save.token_of(self.plan.pop(0))
                if t in ltok:
                    return legal[ltok.index(t)]
                self.plan = []
            from .engine import native, prior
            _, ns = native()
            deadline = 10.0 if self.privileged else 3.0
            path, _ = ns.policy_search(ctx.true_session.clone(), deadline=deadline, seed=182, prior=prior())
            plan = [tuple(a) for a in path or ()]
            if plan and save.token_of(plan[0]) in ltok:
                self.plan = plan[1:]
                return legal[ltok.index(save.token_of(plan[0]))]
            return ("end",) if ("end",) in legal else legal[0]
        from GakumasCLI.scenario.exam_session import greedy_policy
        world = ctx.worlds(1)[0]
        choice = greedy_policy(world, list(world.deck.hand))
        a = ("end",) if choice is None else ("play", int(choice))
        return a if a in legal else (("end",) if ("end",) in legal else legal[0])


def _rules():
    return int(engine.provenance()["rules_version"])


def rescore_run(src: Path, out_root: Path | None, dry=False):
    """→ 统计 dict。out_root 为 None 或 dry 时不写文件。"""
    info = json.loads((src / "run.json").read_text())
    if info.get("kind") == "template" and not info.get("template_seeds"):
        # 2026-11-09 以前的题模板评测每次临时抽种子，牌序没存下来，照固定种子重打就成了另一局
        raise ValueError("旧版题模板评测（临时种子）没法重算")
    rules = _rules()
    old_rules = (info.get("engine") or {}).get("rules_version")
    priv, sees = bool(info.get("privileged")), bool(info.get("sees_seed")) or info.get("sees") == "seed"
    fallback = "search" if (priv or sees) else "greedy"
    algo = ReplayAlgo(priv, sees, fallback, dry=dry)
    probs = {}
    for p, rows in load_set(info["set"], template=info.get("kind") == "template"):
        for row in rows:
            probs[(p["id"], int(row["index"]))] = (p, row)
    stats = {"run": src.name, "from_rules": old_rules, "episodes": 0, "replayed": 0, "diverged": 0,
             "missing": 0, "same_score": 0, "fallback": fallback, "delta": 0}
    new_name = src.name + SUFFIX_FMT.format(rules=rules)
    tw = None
    if not dry and out_root is not None:
        out = out_root / new_name
        out.mkdir(parents=True, exist_ok=True)
        fh = open(out / "episodes.jsonl.zst", "wb")
        tw = io.TextIOWrapper(zstandard.ZstdCompressor(level=6).stream_writer(fh), encoding="utf-8")
    total, budget = 0, info.get("step_seconds")
    for e in read_episodes(src):
        key = (e["id"], int(e["seed_index"]))
        if key not in probs:
            stats["missing"] += 1
            continue
        p, row = probs[key]
        tokens = e["route"].split(" ") if e.get("route") else []
        algo.load(tokens, e.get("err") or (None if e["final"].get("finished") else "原记录没有打完"))
        if e.get("exam_sha") and e["exam_sha"] != save.seed_sha(row["seed"]):
            raise ValueError(f"{key} 的牌序和原记录对不上")
        ep = play_episode(p, row, algo, budget, keep_obs=not dry)
        stats["episodes"] += 1
        if algo.diverged is None:
            stats["replayed"] += 1
        else:
            stats["diverged"] += 1
        old_steps = e.get("steps") or []
        upto = algo.diverged if algo.diverged is not None else len(ep["steps"])
        for j, s in enumerate(ep["steps"][:upto]):
            if j < len(old_steps):
                o = old_steps[j]
                for f in ("algo_meta", "step_ms", "cpu_ms", "worlds", "over"):
                    if f in o:
                        s[f] = o[f]
        if dry and isinstance(ep.get("err"), str) and ep["err"].startswith("Diverged"):
            ep["err"] = None
        if not dry:
            f = ep["final"]
            f["secs"] = round(sum(s["step_ms"] or 0 for s in ep["steps"]) / 1000, 3)
            f["over_steps"] = sum(1 for s in ep["steps"] if s.get("over"))
            f["begin_s"] = e["final"].get("begin_s", f["begin_s"])
            f["wall_s"] = e["final"].get("wall_s", f["wall_s"])
            ep["at"] = e.get("at", ep["at"])
            ep["run"] = new_name
            if algo.diverged is not None:
                ep["rescore"] = {"diverged_at": algo.diverged, "from_score": e["final"]["score"]}
        if ep["final"]["score"] == e["final"]["score"]:
            stats["same_score"] += 1
        stats["delta"] += ep["final"]["score"] - e["final"]["score"]
        total += ep["final"]["score"]
        if tw is not None:
            tw.write(json.dumps(ep, ensure_ascii=False) + "\n")
    if tw is not None:
        tw.close()
        new = dict(info)
        new["run"] = new_name
        new["engine"] = engine.provenance()
        if os.environ.get("GKMS_COMMIT"):
            new["engine"]["gkms_commit"] = os.environ["GKMS_COMMIT"]
        new["rules"] = rules
        new["episodes"] = stats["episodes"]
        new["mean_score"] = round(total / stats["episodes"]) if stats["episodes"] else None
        new["rescore"] = {"from_run": src.name, "from_rules": old_rules, "replayed": stats["replayed"],
                          "diverged": stats["diverged"], "fallback": fallback,
                          "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
        (out_root / new_name / "run.json").write_text(json.dumps(new, ensure_ascii=False, indent=1))
    return stats


def _work(args):
    src, out_root, dry = args
    t = time.time()
    try:
        st = rescore_run(Path(src), Path(out_root) if out_root else None, dry)
    except Exception as e:
        st = {"run": Path(src).name, "error": f"{type(e).__name__}: {e}"}
    st["secs"] = round(time.time() - t, 1)
    return st


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("runs", nargs="+")
    ap.add_argument("--out", default=None, help="新运行写到这里（不写就只统计）")
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--log", default=None, help="每个运行的统计追加到这个 jsonl")
    a = ap.parse_args(argv)
    out = str(Path(a.out).expanduser().resolve()) if a.out else None
    runs = sorted((str(Path(r).expanduser().resolve()) for r in a.runs),
                  key=lambda r: -(Path(r) / "episodes.jsonl.zst").stat().st_size)
    if out:
        Path(out).mkdir(parents=True, exist_ok=True)
    log = open(a.log, "a") if a.log else None
    with Pool(a.jobs) as pool:
        for st in pool.imap_unordered(_work, [(r, out, a.dry) for r in runs]):
            print(json.dumps(st, ensure_ascii=False), flush=True)
            if log:
                log.write(json.dumps(st, ensure_ascii=False) + "\n")
                log.flush()


if __name__ == "__main__":
    sys.exit(main())
