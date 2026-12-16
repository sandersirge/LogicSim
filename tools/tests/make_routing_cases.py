"""Writes tests/routing_cases.json: wire routes between two pins around parts, other signals' wires
and pins, with the cost each should have (a step costs 10, a bend 40, crossing a wire 60, a step on a text note 30) and, where
only one route has that cost, its corners. Run by tests/routing_test.cpp and
web/engine-tests/routing.spec.ts, which also check that both find the same corners.

    python tools/tests/make_routing_cases.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
cases = []


def case(name, start, end, cost, bends=None, corners=None, parts=(), others=(), avoid=(),
         start_facing="east", end_facing="west", notes=()):
    c = {"name": name, "from": list(start), "to": list(end), "fromFacing": start_facing, "toFacing": end_facing,
         "parts": [list(p) for p in parts], "others": [[list(p) for p in o] for o in others],
         "avoid": [list(p) for p in avoid], "notes": [list(n) for n in notes], "cost": cost}
    if bends is not None:
        c["bends"] = bends
    if corners is not None:
        c["corners"] = [list(p) for p in corners]
    cases.append(c)


case("a straight wire", (0, 0), (10, 0), 100, 0, [(0, 0), (10, 0)])
case("the usual Z through the middle", (0, 0), (10, 4), 220, 2, [(0, 0), (5, 0), (5, 4), (10, 4)])
case("around a part in the way", (0, 5), (12, 5), 340, 4, parts=[(4, 3, 8, 7)])
case("a Z whose middle column is blocked", (0, 0), (10, 6), 240, 2, parts=[(4, 1, 6, 5)])
case("back to an input on the left (feedback)", (10, 0), (0, 0), 320, 4)
case("not along another signal's wire", (0, 0), (10, 0), 280, 4, others=[[(2, 0), (8, 0)]])
case("crossing a wire is cheaper than a long way round", (0, 0), (10, 0), 160, 0, [(0, 0), (10, 0)],
     others=[[(5, -5), (5, 5)]])
case("not through another signal's pin", (0, 0), (10, 0), 280, 4, avoid=[(5, 0)])
# The usual Z would turn on the other wire: it goes through another column and crosses it once
case("no corner on another wire", (0, 0), (10, 4), 280, 2, others=[[(5, -5), (5, 10)]])
case("a pin facing down", (0, 0), (6, 6), 160, 1, [(0, 0), (0, 6), (6, 6)], start_facing="south")
case("between rows of parts", (0, 4), (20, 4), 200, 0, [(0, 4), (20, 4)],
     parts=[(4, 0, 8, 3), (12, 0, 16, 3), (4, 5, 8, 8), (12, 5, 16, 8)])
case("through a gap", (0, 6), (20, 6), 460, 4,
     parts=[(8, -20, 10, -2), (8, 2, 10, 20)])
# A note on the way costs 30 a step: across a short one is cheapest, a long one is gone round
case("across a short note", (0, 0), (10, 0), 250, 0, [(0, 0), (10, 0)], notes=[(3, -1, 7, 1)])
case("round a long note", (0, 0), (30, 0), 480, 4, notes=[(3, -1, 27, 0)])
case("no way out", (0, 0), (10, 0), None, avoid=[(1, 0), (0, 1), (0, -1), (-1, 0)], start_facing="any")

# The corners both versions find (equal-cost routes are told apart the same way in both)
FOUND = {
    'round a long note': [(0, 0), (2, 0), (2, 1), (28, 1), (28, 0), (30, 0)],
    'a straight wire': [(0, 0), (10, 0)],
    'the usual Z through the middle': [(0, 0), (5, 0), (5, 4), (10, 4)],
    'around a part in the way': [(0, 5), (3, 5), (3, 8), (9, 8), (9, 5), (12, 5)],
    'a Z whose middle column is blocked': [(0, 0), (3, 0), (3, 6), (10, 6)],
    'back to an input on the left (feedback)': [(10, 0), (11, 0), (11, 1), (-1, 1), (-1, 0), (0, 0)],
    "not along another signal's wire": [(0, 0), (1, 0), (1, 1), (9, 1), (9, 0), (10, 0)],
    'crossing a wire is cheaper than a long way round': [(0, 0), (10, 0)],
    "not through another signal's pin": [(0, 0), (4, 0), (4, 1), (7, 1), (7, 0), (10, 0)],
    'no corner on another wire': [(0, 0), (4, 0), (4, 4), (10, 4)],
    'a pin facing down': [(0, 0), (0, 6), (6, 6)],
    'between rows of parts': [(0, 4), (20, 4)],
    'through a gap': [(0, 6), (7, 6), (7, 1), (13, 1), (13, 6), (20, 6)],
}
for c in cases:
    if c["name"] in FOUND and "corners" not in c:
        c["corners"] = [list(p) for p in FOUND[c["name"]]]

out = ROOT / "tests" / "routing_cases.json"
out.write_text(json.dumps({"about": __doc__.strip().splitlines()[0], "cases": cases}, indent=1) + "\n",
               encoding="utf-8", newline="\n")
print(f"{len(cases)} cases written to {out}")
