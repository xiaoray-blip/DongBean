"""Offline synthetic evidence only. Run python -B tools/eval/test_gate.py."""
import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import gate

DAY = 86_400_000
WEEK = 7 * DAY
SIZES = dict(instruction=100, json=50, knowledge=200, format=200)


def digest(value):
    return hashlib.sha256(str(value).encode()).hexdigest()


def uid(n):
    return "00000000-0000-4000-8000-%012x" % n


def exposures(start, week, wins):
    rows = []
    for i in range(100):
        for j, arm in enumerate("AB"):
            n = week * 1000 + 2 * i
            rows.append(dict(eventId=uid(n + j), sid=uid(n + 400), ts=start + i * WEEK // 100 + j,
                             arm=arm, theme="new" if week == 6 and i % 2 else "dev" if i % 2 else "tech",
                             experiment=True, independent=False, waitMs=100,
                             label="pos" if (i < wins) == (arm == "A") else "neutral"))
    return rows


def pair(i, ts):
    for j in range(500):
        a, b = f"left{i}x{j}.example.org", f"right{i}x{j}.example.org"
        group = digest(json.dumps(["host-pair-v1", a, b], separators=(",", ":")))
        if int(group, 16) % 10 == 0:
            return dict(id=digest("pair" + str(i)), group=group, status="active", split="holdout",
                        sid=uid(100000 + i * 3), ts=ts,
                        a=dict(eventId=uid(100001 + i * 3), host=a),
                        b=dict(eventId=uid(100002 + i * 3), host=b))
    raise AssertionError("no test group")


def fixture(folder):
    today = gate._now()
    start = today + DAY
    tests = {name: {digest(name + str(i)): [1, 1] for i in range(n)} for name, n in SIZES.items()}
    plan = dict(start=start, initialCorpus=100, priorThemes=["tech"],
                questions={digest("q" + str(i)): digest("answer" + str(i)) for i in range(3)},
                benchmarkHashes={key: digest("\n".join(sorted(test))) for key, test in tests.items()})
    path = Path(folder) / "registration.json"
    rid = gate.register(plan, path)
    weeks = []
    for i in range(6):
        begin = start + i * WEEK
        weeks.append(dict(start=begin, end=begin + WEEK, baseline="rank-v0", registrationId=rid,
                          corpus=101 + i, safetyEvents=0,
                          retrieved={q: [answer] for q, answer in plan["questions"].items()},
                          exposures=exposures(begin, i + 1, 43 + i * 6)))
    held = [pair(i, start + 3 * WEEK) for i in range(200)]
    candidate = dict(source="observed", candidateId="model-v2", sha256=digest("new"),
                     baselineSha256=digest("old"), round=1, start=start + 6 * WEEK, temperature=0,
                     scores={row["id"]: [int(i % 4 > 0), int(i % 16 > 0)] for i, row in enumerate(held)},
                     benchmarks=tests, reference=weeks[-1]["exposures"],
                     exposures=exposures(start + 6 * WEEK, 7, 50))
    report = dict(registration=gate.load_registration(path), registrationId=rid, source="observed",
                  weeks=weeks, holdout=held, trainGroups=["1" * 64], history=[], candidate=candidate)
    return path, plan, report


class GateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.path, cls.plan, cls.raw = fixture(cls.tmp.name)
        clock = patch.object(gate, "_now", return_value=cls.plan["start"] + 8 * WEEK)
        clock.start()
        cls.addClassCleanup(clock.stop)

    def setUp(self):
        self.report = copy.deepcopy(self.raw)
        self.weeks = self.report["weeks"]
        self.candidate = self.report["candidate"]

    def check(self, name):
        self.assertFalse(gate.evaluate(self.report)["checks"][name], name)

    def test_real_time_and_registration_freeze(self):
        with patch.object(gate, "_now", return_value=self.plan["start"] + 6 * WEEK - 1):
            self.assertFalse(gate.evaluate(self.report)["g3"])
        with self.assertRaises(ValueError):
            gate.register(self.plan, self.path.with_suffix(".other"))
        with self.assertRaises(FileExistsError):
            gate.register(dict(self.plan, start=gate._now() + DAY), self.path)
        changed = json.loads(self.path.read_text(encoding="utf-8"))
        self.report["registration"] = changed
        self.check("registration")
        changed["plan"]["initialCorpus"] = 1
        altered = self.path.with_name("tampered.json")
        altered.write_text(json.dumps(changed), encoding="utf-8")
        with self.assertRaises(ValueError):
            gate.load_registration(altered)

    def test_full_pass_and_independent_g3(self):
        summary = gate.evaluate(self.report)
        self.assertTrue(summary["g4"], summary)
        self.assertEqual(summary["candidateId"], "model-v2")
        self.assertEqual(summary["sha256"], digest("new"))
        self.assertEqual(summary["holdout"], 200)
        self.assertEqual(summary["metrics"]["sessions"][-1]["wins"], 73)
        self.assertAlmostEqual(summary["metrics"]["trend"]["p"], 2 / 720)
        self.assertAlmostEqual(summary["metrics"]["trend"]["sen"], 0.06)
        for name in ["holdout", "trainGroups", "history", "candidate"]:
            del self.report[name]
        summary = gate.evaluate(self.report)
        self.assertTrue(summary["g3"])
        self.assertEqual(summary["holdout"], 0)
        self.assertFalse(summary["g4"])

    def test_missing_synthetic_or_forged_evidence_fails_closed(self):
        for report in [None, {}, {"g3": True, "g4": True, "holdout": 500},
                       dict(self.report, source="synthetic"), dict(self.report, synthetic=True),
                       dict(self.report, registrationId=digest("forged")),
                       dict(self.report, weeks=self.weeks[::-1]), dict(self.report, weeks=self.weeks * 2)]:
            summary = gate.evaluate(report)
            self.assertFalse(summary["g3"])
            self.assertFalse(summary["g4"])
        self.weeks[2]["baseline"] = "other"
        self.check("weeks")

    def test_scores_are_per_independent_session(self):
        last = self.weeks[-1]["exposures"]
        for i, row in enumerate(last):
            row["sid"] = uid(50000 + int(i >= 146))
        result = gate.evaluate(self.report)
        self.assertEqual(result["metrics"]["sessions"][-1]["wins"], 1)
        self.assertFalse(result["checks"]["V1"])
        last[1]["eventId"] = last[0]["eventId"]
        self.check("weeks")

    def test_base_can_lack_a_gesture_without_lowering_waits(self):
        rows = self.weeks[0]["exposures"]
        for i, row in enumerate(rows):
            if i < 180:
                row.update(arm="base", independent=True, waitMs=None)
            else:
                row["waitMs"] = 250 if i >= 198 else 100
        result = gate.evaluate(self.report)
        self.assertTrue(result["checks"]["weeks"])
        self.assertEqual(result["metrics"]["p95"][0], 250)
        self.assertAlmostEqual(result["metrics"]["entropy"][0], 0.6931471805599453)
        rows[-1]["waitMs"] = None
        self.check("weeks")
        for row in rows:
            row.update(arm="base", waitMs=None)
        self.check("weeks")

    def test_session_cannot_cross_weeks(self):
        self.weeks[-1]["exposures"][0]["sid"] = self.weeks[1]["exposures"][0]["sid"]
        self.check("weeks")

    def test_noise_ties_and_exploration_never_add_wins(self):
        rows = self.weeks[-1]["exposures"]
        rows[0]["label"] = "noise"
        rows[2]["arm"], rows[2]["independent"] = "base", True
        rows[5]["label"] = "pos"
        result = gate.evaluate(self.report)["metrics"]["sessions"][-1]
        self.assertEqual((result["wins"], result["losses"], result["ties"]), (70, 27, 3))

    def test_exact_trend_with_ties_and_confounding(self):
        for i in range(6):
            start = self.weeks[i]["start"]
            self.weeks[i]["exposures"] = exposures(start, i + 1, 68)
        trend = gate.evaluate(self.report)["metrics"]["trend"]
        self.assertEqual(trend["p"], 1)
        self.check("V2")
        for i in range(6):
            rows = exposures(self.weeks[i]["start"], i + 1, 62 + 3 * i)
            for j in range(0, len(rows), 2):
                if rows[j]["label"] == "pos":
                    rows[j]["label"] = "strong_pos"
                    if j < 12 * i:
                        rows[j + 1]["label"] = "pos"
            self.weeks[i]["exposures"] = rows
        self.check("V2")

    def test_growth_recall_and_fixed_questions(self):
        self.weeks[1]["corpus"] -= 1
        self.check("V3")
        self.weeks[1]["corpus"] += 1
        questions = self.weeks[-1]["retrieved"]
        q = next(iter(questions))
        questions[q] = []
        self.check("V3")
        questions[digest("substitute")] = questions.pop(q)
        self.check("V3")

    def test_coverage_novelty_latency_and_safety(self):
        for item in self.weeks[-1]["exposures"]:
            if item["theme"] == "new":
                item["theme"] = "dev"
        self.check("V4")
        for item in self.weeks[-1]["exposures"]:
            item["theme"] = "tech"
            item["waitMs"] = 111
        self.check("V4")
        self.check("V5")
        for item in self.weeks[-1]["exposures"]:
            item["waitMs"] = 110
        self.assertTrue(gate.evaluate(self.report)["checks"]["V5"])
        self.weeks[2]["safetyEvents"] = 1
        self.check("V5")

    def test_underpowered_candidate_cannot_clear_the_model_gate(self):
        missing = self.report["holdout"].pop()
        self.report["candidate"]["scores"].pop(missing["id"])
        result = gate.evaluate(self.report)
        self.assertTrue(result["g3"])
        self.assertEqual(result["holdout"], 199)
        self.assertFalse(result["g4"])

    def test_holdout_is_verified_not_a_counter(self):
        row = self.report["holdout"][0]
        for change in [dict(id=digest("pair1")), dict(split="train"), dict(status="superseded"),
                       dict(group="a" * 64), dict(sid=self.report["holdout"][1]["sid"]),
                       dict(b={"eventId": row["a"]["eventId"], "host": row["b"]["host"]})]:
            self.report["holdout"][0] = dict(row, **change)
            self.assertEqual(gate.evaluate(self.report)["holdout"], 0)
        self.report["holdout"][0] = row
        self.report["trainGroups"].append(row["group"])
        self.assertEqual(gate.evaluate(self.report)["holdout"], 0)

    def test_reuse_limit_old_and_new_groups(self):
        group_ids = [item["group"] for item in self.report["holdout"]]
        self.candidate["round"] = 6
        self.report["history"] = [dict(round=i, ts=self.plan["start"] + 2 * WEEK + i,
                                       groups=group_ids[:]) for i in range(1, 6)]
        self.check("rotation")
        for retained in self.report["holdout"][60:]:
            retained["ts"] = self.plan["start"] + WEEK
        old = [pair(500 + i, 1)["group"] for i in range(60)]
        for decision in self.report["history"]:
            decision["groups"][:60] = old
        self.assertTrue(gate.evaluate(self.report)["g4"])
        self.report["holdout"][0]["ts"] -= WEEK
        self.check("rotation")
        self.report["holdout"][0]["ts"] += WEEK
        self.report["trainGroups"].append(old[0])
        self.assertFalse(gate.evaluate(self.report)["g4"])

    def test_paired_scores_current_model_and_trial_binding(self):
        self.candidate["scores"] = {q: [1, 1] for q in self.candidate["scores"]}
        self.check("bootstrap")
        del self.candidate["sha256"]
        self.check("candidate")
        self.assertFalse(gate.evaluate(self.report)["g4"])

    def test_general_absolute_drop_and_format_error_bound(self):
        tests = self.candidate["benchmarks"]
        for key in list(tests["instruction"])[:4]:
            tests["instruction"][key] = [1, 0]
        self.check("general")
        one, two = list(tests["format"])[:2]
        tests["format"][one] = [1, 0]
        self.assertTrue(gate.evaluate(self.report)["checks"]["format"])
        tests["format"][two] = [1, 0]
        self.check("format")
        tests["knowledge"][digest("other")] = tests["knowledge"].pop(next(iter(tests["knowledge"])))
        self.check("general")

    def test_trial_seven_days_win_and_entropy(self):
        rows = self.candidate["exposures"]
        rows[0]["label"] = "neutral"
        self.check("interleave")
        rows[0]["label"] = "pos"
        for row in rows:
            row["theme"] = "dev"
        self.check("entropy")
        self.candidate["exposures"] = rows[:160]
        self.check("interleave")

    def test_strict_json_does_not_accept_duplicate_keys(self):
        data = self.path.with_name("duplicates.json")
        data.write_text('{"source":"synthetic","source":"observed"}', encoding="utf-8")
        with self.assertRaises(ValueError):
            gate.load_json(data)


if __name__ == "__main__":
    unittest.main()
