"""Offline checks for source isolation and preference loss weighting."""

import hashlib
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tune


def examples(tasks=3, corrections=0, calendar=False):
    rows = []
    for i in range(tasks):
        kinds = ["time", "layout", "sequence"]
        if calendar:
            kinds.append("calendar")
        for kind in kinds:
            apps = f"app{i}:home" if kind == "sequence" else f"home:app{i}"
            rows.append(dict(question=f"问题 {kind} {i}", answer=f"答复 {kind} {i}",
                             preferenceKey=f"{kind}:{apps}"))
    rows.extend(dict(question=f"纠正 {i}", answer=f"改 {i}") for i in range(corrections))
    return rows


class PreferenceTrainingTests(unittest.TestCase):
    def test_mixed_sources_and_independent_task_groups(self):
        rows = examples(4, 4)
        train, held = tune.prepare({"samples": rows})
        self.assertEqual((len(train), len(held)), (12, 4))
        self.assertEqual((train, held), tune.prepare({"samples": rows[::-1]}))
        self.assertEqual(sum(q.startswith("纠正") for q, _ in held), 1)
        self.assertEqual(len({q[-1] for q, _ in held if q.startswith("问题")}), 1)
        self.assertEqual(set(train).intersection(held), set())
        self.assertEqual(tuple(map(len, tune.prepare({"samples": examples()}))), (6, 3))

    def test_minimum_grouped_round_up(self):
        for tasks, calendar, expected in [(5, False, (9, 6)), (6, False, (12, 6)),
                                          (6, True, (16, 8)), (2, True, (4, 4))]:
            rows = examples(tasks, calendar=calendar)
            train, held = tune.prepare({"samples": rows})
            self.assertEqual((len(train), len(held)), expected)
            self.assertTrue({q[-1] for q, _ in held}.isdisjoint(q[-1] for q, _ in train))

    def test_fail_closed(self):
        with self.assertRaises(tune.Rejected):
            tune.prepare({"samples": examples(2)})
        rows = examples()
        for changes in [dict(preferenceKey=rows[0]["preferenceKey"]),
                        dict(preferenceKey=None), dict(preferenceKey="bad/path")]:
            with self.assertRaises(tune.Rejected):
                tune.prepare({"samples": [*rows[:-1], dict(rows[-1], **changes)]})
        with self.assertRaises(tune.Rejected):
            tune.prepare({"samples": [dict(x, answer="重复") for x in rows]})

    def test_manual_split_unchanged(self):
        rows = examples(0, 11)
        train, held = tune.prepare({"samples": rows})
        expected = sorted(((x["question"], x["answer"]) for x in rows),
                          key=lambda x: hashlib.sha256(tune.key(x[0]).encode()).digest())
        self.assertEqual((train, held), (expected[3:], expected[:3]))

    def test_response_only_weights(self):
        # All prompts and the manual correction repeat token 4, which is
        # unique in preference targets. Repetition within one row counts once.
        rows = [([4], [1, 4, 4, 7]), ([4], [1]), ([4], [1]), ([4], [1]), ([4], [4])]
        weights = tune._preference_weights(rows, [True] * 4 + [False])
        self.assertIsNone(weights[-1])
        self.assertEqual(weights[0][1], weights[0][3])
        self.assertAlmostEqual(weights[0][1], weights[0][0] * 2)
        for (_, target), vector in zip(rows[:-1], weights[:-1]):
            self.assertEqual(len(vector), len(target) + 1)
            self.assertAlmostEqual(sum(vector), 1)
            self.assertTrue(0 < vector[-1] <= .125 + 1e-12)


if __name__ == "__main__":
    unittest.main()
