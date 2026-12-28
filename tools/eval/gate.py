"""Offline G3/G4 evaluator. All times are UTC Unix milliseconds.

python -B tools/eval/gate.py register --plan PLAN.json --out REGISTRATION.json
python -B tools/eval/gate.py evaluate REPORT.json --registration REGISTRATION.json --require g3

Explicit registration only. Supply a future start, initialCorpus (valid count),
priorThemes (all previously positive themes), and questions (confirmed question
SHA-256 -> correct source URL SHA-256). Optional benchmarkHashes freeze separate
instruction/JSON/knowledge/format test sets for G4. Each hash covers the sorted
lowercase item hashes joined with LF and no trailing newline. Retain the original
file and its registrationId independently. Local timestamps and digests detect
inconsistent evidence, not malicious replacement of all records and the clock.

REPORT contains source="observed", registrationId and six weeks in order.
Each week supplies start, end (exclusive), registrationId, baseline="rank-v0",
corpus (valid count at end), safetyEvents, retrieved (question hash -> list
of <=5 source hashes), exposures in time order. Each exposure contains eventId,
sid, ts, theme, arm, label, experiment, independent, waitMs. Include base traffic.
Only base events may use waitMs=null when no gesture was observed. Such events
still count for theme coverage but never enter the wait percentile.
Other report fields are optional for G3:
* holdout: independent active M14 rows {id,group,status,split,sid,ts,a,b}, a and
  b contain eventId and canonical host. To keep bootstrap draws independent,
  select at most one pair per session AND per unordered host group. Duplicate
  groups, sessions or reused exposures invalidate the whole submitted sample.
  trainGroups lists all training groups.
* history: previous decisions in order {round,ts,groups}, [] before first use.
* candidate: source="observed", candidateId, sha256, baselineSha256, round,
  temperature=0, start, reference (previous seven days of exposures), exposures
  (seven trial days), scores (holdout ID -> [current,candidate] pair credits),
  benchmarks (instruction/json/knowledge/format maps, item hash -> [current,
  candidate] binary success; 100/50/200/200 items).
Import with evaluate({**load_json(path), "registration": load_registration(reg_path)}).
No training, deployment, networking, automatic registration or history writes.
"""
import argparse
import hashlib
import itertools
import json
import math
import os
import random
import re
import stat
import time
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from statistics import median

DAY = 86_400_000
WEEK = 7 * DAY
BENCHMARKS = dict(instruction=100, json=50, knowledge=200, format=200)
RULES = "dongbean-six-weeks-v1"
V = ("V1", "V2", "V3", "V4", "V5")
MODEL = ("holdout", "rotation", "candidate", "bootstrap", "general", "format", "interleave", "entropy")
INVALID = (KeyError, TypeError, ValueError, OverflowError, AttributeError, RecursionError)
LABELS = ("noise", "neutral", "weak_neg", "strong_neg", "weak_pos", "pos", "strong_pos")


def _now():
    return time.time_ns() // 1_000_000


def _require(condition):
    if not condition:
        raise ValueError("Incomplete or inconsistent local evidence")


def _hex(value):
    return type(value) is str and bool(re.fullmatch("[0-9a-f]{64}", value))


def _uuid(value):
    return type(value) is str and bool(re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", value))


def _theme(value):
    return type(value) is str and bool(re.fullmatch("[a-z]{1,32}", value))


def _count(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def _number(value):
    return type(value) in (int, float) and math.isfinite(value)


def _hash(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _unique(entries):
    result = {}
    for key, value in entries:
        _require(key not in result)
        result[key] = value
    return result


def load_json(path):
    """Reject duplicate keys, NaN and Infinity before interpreting any fields."""
    def finite(value):
        result = float(value)
        _require(math.isfinite(result))
        return result

    with Path(path).open(encoding="utf-8") as stream:
        obj = json.load(stream, object_pairs_hook=_unique, parse_constant=finite, parse_float=finite)
    _require(type(obj) is dict)
    return obj


def _plan(plan):
    required = {"start", "initialCorpus", "priorThemes", "questions"}
    _require(type(plan) is dict and required <= plan.keys() <= required | {"benchmarkHashes"})
    _require(_count(plan["start"]) and _count(plan["initialCorpus"]))
    prior = plan["priorThemes"]
    _require(type(prior) is list and all(map(_theme, prior)) and len(set(prior)) == len(prior))
    q = plan["questions"]
    _require(type(q) is dict and q and all(map(_hex, q)) and all(map(_hex, q.values())))
    _require(len(set(q.values())) == len(q) <= plan["initialCorpus"])
    if "benchmarkHashes" in plan:
        pinned = plan["benchmarkHashes"]
        _require(type(pinned) is dict and pinned.keys() == BENCHMARKS.keys() and all(map(_hex, pinned.values())))


@dataclass(frozen=True)
class _Registration:
    # A plain JSON object embedded in a report is not a registration file.
    body: str
    registration_id: str


def register(plan, path):
    _plan(plan)
    now = _now()
    _require(plan["start"] > now)
    body = dict(rules=RULES, registeredAt=now, baseline="rank-v0", plan=plan)
    rid = _hash(_canonical(body))
    content = _canonical(dict(body, registrationId=rid)) + "\n"
    with open(path, "x", encoding="utf-8", newline="\n",
              opener=lambda p, flags: os.open(p, flags, 0o600)) as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    return rid


def load_registration(path):
    path = Path(path)
    info = path.lstat()
    _require(stat.S_ISREG(info.st_mode) and info.st_size < 4 * 1024 * 1024)
    document = load_json(path)
    _require(document.keys() == {"rules", "registeredAt", "registrationId", "baseline", "plan"})
    _require(document["rules"] == RULES and document["baseline"] == "rank-v0")
    stamp, plan = document["registeredAt"], document["plan"]
    _plan(plan)
    _require(_count(stamp) and stamp <= _now() and stamp < plan["start"])
    # The original file must predate observation. ctime also catches backdated copies.
    for ns in (info.st_mtime_ns, info.st_ctime_ns):
        ms = ns // 1_000_000
        _require(abs(ms - stamp) <= 5000 and ms < plan["start"])
    rid = document.pop("registrationId")
    body = _canonical(document)
    _require(rid == _hash(body))
    return _Registration(body, rid)


def _trend(values):
    """Exact two-sided Mann-Kendall including ties; Sen slope per week."""
    _require(len(values) == 6)

    def statistic(sequence):
        return sum((b > a) - (b < a) for a, b in itertools.combinations(sequence, 2))

    observed = statistic(values)
    extreme = sum(abs(statistic(p)) >= abs(observed) for p in itertools.permutations(values))
    slopes = [(values[j] - values[i]) / (j - i) for i, j in itertools.combinations(range(6), 2)]
    return dict(mk=observed, p=extreme / 720, sen=median(slopes))


def _sessions(scores):
    wins = sum(v > 0 for v in scores.values())
    losses = sum(v < 0 for v in scores.values())
    n = wins + losses
    _require(n > 0)
    rate = wins / n
    z = 1.959963984540054
    center = (wins + z**2 / 2) / (n + z**2)
    half = z * math.sqrt(n * rate * (1 - rate) + z**2 / 4) / (n + z**2)
    # Exact two-sided binomial tail under p=1/2 via adjacent PMF ratios.
    k = min(wins, losses)
    mass = math.comb(n, k) / (1 << n)
    tail = mass
    for i in range(k, 0, -1):
        mass *= i / (n - i + 1)
        tail += mass
        if mass < 1e-16 * tail:
            break
    return dict(wins=wins, losses=losses, ties=len(scores) - n,
                rate=rate, lower=max(0, center - half), upper=min(1, center + half),
                pValue=min(1, 2 * tail))


def _traffic(rows, start, seen_events, seen_sessions, *, full_week=False):
    _require(type(rows) is list and rows)
    themes, scores, days = Counter(), defaultdict(int), set()
    sessions, positive, waits = set(), set(), []
    b_points = b_count = 0
    previous = start
    for row in rows:
        _require(type(row) is dict and row.keys() == {
            "eventId", "sid", "ts", "arm", "label", "theme", "experiment", "independent", "waitMs"})
        event, sid, ts = row["eventId"], row["sid"], row["ts"]
        _require(_uuid(event) and event not in seen_events and _uuid(sid) and sid not in seen_sessions)
        _require(_count(ts) and previous <= ts < start + WEEK)
        previous = ts
        seen_events.add(event)
        sessions.add(sid)
        theme, label, arm = row["theme"], row["label"], row["arm"]
        _require(_theme(theme) and label in LABELS and arm in ("A", "B", "base"))
        _require(type(row["experiment"]) is bool and type(row["independent"]) is bool)
        if row["waitMs"] is None:
            _require(arm == "base")
        else:
            _require(_number(row["waitMs"]) and 0 <= row["waitMs"] < DAY)
            waits.append(row["waitMs"])
        themes[theme] += 1
        points = {"strong_pos": 2, "pos": 1}.get(label, 0)
        if points:
            positive.add(theme)
        if arm == "base":
            continue
        _require(row["experiment"] and not row["independent"])
        if label == "noise":
            continue
        days.add((ts - start) // DAY)
        scores[sid] += points if arm == "A" else -points
        if arm == "B":
            b_points += points
            b_count += 1
    seen_sessions.update(sessions)
    _require(not full_week or len(days) == 7)
    _require(waits and 0 < b_count)
    entropy = -sum(count / len(rows) * math.log(count / len(rows)) for count in themes.values())
    return dict(sessions=_sessions(scores), baseline=b_points / b_count, positive=positive,
                entropy=entropy, p95=sorted(waits)[math.ceil(0.95 * len(waits)) - 1])


def _recall(results, questions):
    _require(type(results) is dict and results.keys() == questions.keys())
    hits = 0
    for key, urls in results.items():
        _require(type(urls) is list and len(urls) <= 5 and all(map(_hex, urls)) and len(set(urls)) == len(urls))
        hits += questions[key] in urls
    return hits / len(questions)


def _weeks(report, plan, now, checks, metrics):
    weeks = report["weeks"]
    _require(type(weeks) is list and len(weeks) == 6 and now >= plan["start"] + 6 * WEEK)
    events, sessions, positive = set(), set(), set(plan["priorThemes"])
    traffic, growth, recall, new = [], [], [], []
    corpus = plan["initialCorpus"]
    for i, week in enumerate(weeks):
        start = plan["start"] + i * WEEK
        _require(type(week) is dict and week.keys() == {
            "start", "end", "baseline", "registrationId", "corpus", "safetyEvents", "retrieved", "exposures"})
        _require(_count(week["start"]) and week["start"] == start and week["end"] == start + WEEK)
        _require(week["baseline"] == "rank-v0" and week["registrationId"] == report["registrationId"])
        _require(_count(week["corpus"]) and _count(week["safetyEvents"]))
        sample = _traffic(week["exposures"], start, events, sessions)
        traffic.append(sample)
        new.append(len(sample["positive"] - positive))
        positive.update(sample["positive"])
        growth.append(week["corpus"] - corpus)
        corpus = week["corpus"]
        recall.append(_recall(week["retrieved"], plan["questions"]))
    checks["weeks"] = True
    sessions_by_week = [row["sessions"] for row in traffic]
    result = sessions_by_week[-1]
    trend = _trend([value["rate"] for value in sessions_by_week])
    baseline = _trend([row["baseline"] for row in traffic])
    confounded = baseline["p"] < 0.05 and baseline["sen"] > 0
    entropy = [row["entropy"] for row in traffic]
    p95 = [row["p95"] for row in traffic]
    safety = sum(row["safetyEvents"] for row in weeks)
    checks.update(
        V1=result["rate"] > 0.55 and result["lower"] > 0.5,
        V2=trend["p"] < 0.05 and trend["sen"] > 0 and not confounded,
        V3=min(growth) > 0 and recall[5] >= recall[1],
        V4=entropy[0] > 0 and entropy[5] >= 0.85 * entropy[0] and new[5] > 0,
        V5=max(p95[1:]) <= 1.1 * p95[0] and safety == 0,
    )
    metrics.update(sessions=sessions_by_week, trend=trend, baselineTrend=baseline, growth=growth,
                   recall=recall, newThemes=new, entropy=entropy, p95=p95, safetyEvents=safety)
    return events, sessions


def _host(name):
    return (type(name) is str and len(name) <= 253 and not name.startswith("www.")
            and bool(re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}", name))
            and name.rsplit(".", 1)[1] not in ("localhost", "internal", "lan", "local", "home", "invalid"))


def _group_set(values, *, held):
    _require(type(values) is list and values and len(set(values)) == len(values))
    _require(all(_hex(key) and (int(key, 16) % 10 == 0) == held for key in values))
    return set(values)


def _holdout(report, now):
    # Match M14's SHA-256 over the canonical unordered pair, never a declared count.
    train = _group_set(report["trainGroups"], held=False)
    held = report["holdout"]
    _require(type(held) is list and held)
    sessions, events, ids, groups = set(), set(), set(), {}
    for pair in held:
        _require(pair["status"] == "active" and pair["split"] == "holdout")
        _require(_count(pair["ts"]) and 0 < pair["ts"] <= now)
        sid, pid = pair["sid"], pair["id"]
        _require(_uuid(sid) and sid not in sessions and _hex(pid) and pid not in ids)
        sessions.add(sid)
        ids.add(pid)
        a, b = pair["a"], pair["b"]
        for item in (a, b):
            event = item["eventId"]
            _require(_uuid(event) and event not in events and _host(item["host"]))
            events.add(event)
        _require(a["host"] != b["host"])
        group = _hash(_canonical(["host-pair-v1", *sorted([a["host"], b["host"]])]))
        _require(pair["group"] == group and int(group, 16) % 10 == 0)
        _require(group not in groups and group not in train)
        groups[group] = pair["ts"]
    return ids, groups


def _rotation(history, active, now):
    _require(type(history) is list)
    prior, retired = set(), set()
    previous = 0
    for i, entry in enumerate([*history, dict(round=len(history) + 1, ts=now, groups=list(active))]):
        _require(type(entry) is dict and entry.keys() == {"round", "ts", "groups"})
        _require(_count(entry["round"]) and entry["round"] == i + 1)
        stamp = entry["ts"]
        _require(_count(stamp) and previous < stamp <= now)
        groups = _group_set(entry["groups"], held=True)
        _require(groups.isdisjoint(retired))
        if i and i % 5 == 0:
            # Before decision 6, 11, ... replace >=30% of the old set with fresh groups.
            required = (3 * len(prior) + 9) // 10
            _require(len(prior - groups) >= required and len(groups - prior) >= required)
        if i == len(history):
            _require(all(active[group] > previous for group in groups - prior))
            _require(all(active[group] <= previous for group in groups & prior))
        retired.update(prior - groups)
        previous, prior = stamp, groups


def _credits(scores, expected, *, binary):
    _require(type(scores) is dict and scores.keys() == expected)
    allowed = (0, 1) if binary else (0, 0.5, 1)
    result = []
    for key in sorted(scores):
        values = scores[key]
        _require(type(values) is list and len(values) == 2)
        _require(all(_number(v) and v in allowed for v in values))
        result.append(values[1] - values[0])
    return result


def _bootstrap(scores, ids):
    # Exactly one independent observation per group. Keep the two models paired.
    diffs = _credits(scores, ids, binary=False)
    n = len(diffs)
    _require(n >= 2)
    rng = random.Random(15001)
    draws = sorted(sum(rng.choices(diffs, k=n)) / n for _ in range(1000))
    return dict(improvement=sum(diffs) / n, lower=draws[24], upper=draws[974])


def _benchmarks(tests, pinned, checks, metrics):
    _require(type(tests) is dict and tests.keys() == BENCHMARKS.keys())
    general = 0
    for key, n in BENCHMARKS.items():
        values = tests[key]
        _require(type(values) is dict and len(values) == n and all(map(_hex, values)))
        _require(_hash("\n".join(sorted(values))) == pinned[key])
        change = sum(_credits(values, set(values), binary=True))
        if key == "format":
            metrics["formatErrorChange"] = -change / n
            checks["format"] = -change <= 1
        else:
            general += change
    metrics["generalChange"] = general / 350
    checks["general"] = general / 350 >= -0.01


def _candidate(candidate, result, plan, history, groups, now):
    _require(type(candidate) is dict and candidate.keys() == {
        "source", "candidateId", "sha256", "baselineSha256", "round", "start", "temperature",
        "scores", "benchmarks", "reference", "exposures"})
    _require(candidate["source"] == "observed")
    _require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", candidate["candidateId"]))
    _require(_hex(candidate["sha256"]) and _hex(candidate["baselineSha256"]))
    _require(candidate["sha256"] != candidate["baselineSha256"])
    _require(_count(candidate["round"]) and candidate["round"] == len(history) + 1)
    _require(_number(candidate["temperature"]) and candidate["temperature"] == 0)
    start = candidate["start"]
    _require(_count(start) and plan["start"] + 6 * WEEK <= start <= now - WEEK)
    _require(not history or history[-1]["ts"] < start)
    _require(max(groups.values()) <= start)
    result.update(candidateId=candidate["candidateId"], sha256=candidate["sha256"])
    result["checks"]["candidate"] = True


def _trial(candidate, checks, metrics, events, sessions):
    start = candidate["start"]
    ref_events, ref_sessions = set(), set()
    reference = _traffic(candidate["reference"], start - WEEK, ref_events, ref_sessions, full_week=True)
    trial = _traffic(candidate["exposures"], start, events | ref_events, sessions | ref_sessions, full_week=True)
    scores = trial["sessions"]
    checks["interleave"] = scores["rate"] >= 0.5 and not (scores["losses"] > scores["wins"] and scores["pValue"] < 0.05)
    checks["entropy"] = reference["entropy"] > 0 and trial["entropy"] >= 0.9 * reference["entropy"]
    metrics.update(interleave=scores, referenceEntropy=reference["entropy"], trialEntropy=trial["entropy"])


def evaluate(report: dict) -> dict:
    """Check submitted evidence without trusting counters, summaries or report paths."""
    checks = dict.fromkeys(("registration", "weeks", *V, *MODEL), False)
    metrics = {}
    result = dict(g3=False, g4=False, holdout=0, checks=checks, metrics=metrics, candidateId=None, sha256=None)
    now = _now()
    try:
        _require(type(report) is dict and report.keys() <= {
            "registration", "registrationId", "source", "weeks", "holdout", "trainGroups", "history", "candidate"})
        reg = report["registration"]
        _require(type(reg) is _Registration and report["source"] == "observed")
        _require(_hash(reg.body) == reg.registration_id == report["registrationId"])
        plan = json.loads(reg.body)["plan"]
        checks["registration"] = True
        events, sessions = _weeks(report, plan, now, checks, metrics)
        result["g3"] = all(checks[v] for v in V)
    except INVALID:
        return result

    try:
        ids, groups = _holdout(report, now)
        checks["holdout"] = len(ids) >= 200
        history = report["history"]
        _rotation(history, groups, now)
        checks["rotation"] = True
        result["holdout"] = len(ids)
        candidate = report["candidate"]
        _candidate(candidate, result, plan, history, groups, now)
    except INVALID:
        return result

    try:
        metrics["bootstrap"] = _bootstrap(candidate["scores"], ids)
        checks["bootstrap"] = metrics["bootstrap"]["lower"] > 0
    except INVALID:
        pass
    try:
        _benchmarks(candidate["benchmarks"], plan["benchmarkHashes"], checks, metrics)
    except INVALID:
        pass
    try:
        _trial(candidate, checks, metrics, events, sessions)
    except INVALID:
        pass
    result["g4"] = result["g3"] and all(checks[key] for key in MODEL)
    return result


def main():
    parser = argparse.ArgumentParser(description="Offline DongBean prospective G3/G4 evaluation")
    sub = parser.add_subparsers(dest="action", required=True)
    new = sub.add_parser("register", help="freeze a future plan once, never overwrite")
    new.add_argument("--plan", required=True)
    new.add_argument("--out", required=True)
    run = sub.add_parser("evaluate", help="read a report and its separate original registration")
    run.add_argument("report")
    run.add_argument("--registration", required=True)
    run.add_argument("--require", choices=["g3", "g4"], default="g4")
    args = parser.parse_args()
    try:
        if args.action == "register":
            rid = register(load_json(args.plan), args.out)
            print(json.dumps({"registrationId": rid}))
            return 0
        report = load_json(args.report)
        _require("registration" not in report)
        report["registration"] = load_registration(args.registration)
        result = evaluate(report)
        print(json.dumps(result, allow_nan=False, indent=2))
        return 0 if result[args.require] else 1
    except (OSError, *INVALID):
        print(json.dumps(dict(g3=False, g4=False, holdout=0, error="Invalid evidence or registration file")))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
