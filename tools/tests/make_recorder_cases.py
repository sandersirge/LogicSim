"""Writes tests/recorder_cases.json: small circuits, input changes at given ticks and the changes
the simulator should record on watched nets (the timing diagram). Run by tests/recorder_test.cpp
and web/engine-tests/recorder.spec.ts. The expected changes are worked out by hand from the delays.

    python tools/tests/make_recorder_cases.py
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "lessons"))
from common import C  # noqa: E402

cases = []


def case(name, circuit, steps, until, expect):
    """expect: {"label.pin": [[tick, "binary value"], ...]}"""
    cases.append({"name": name, "document": {"format": "logicsim", "version": 1, **circuit.doc()},
                  "steps": steps, "until": until, "expect": expect})


# Two buffers in a row: each passes a change on one tick later
c = C("Buffers")
a = c.add("switch", 2, 2, "A")
b1, b2 = c.add("buffer", 6, 2, "B1"), c.add("buffer", 10, 2, "B2")
y = c.add("led", 14, 2, "Y")
c.wire(a, "out", b1, "in")
c.wire(b1, "out", b2, "in")
c.wire(b2, "out", y, "in")
case("a buffer chain", c, [{"at": 10, "set": {"A": 1}}, {"at": 20, "set": {"A": 0}}], 30, {
    "A.out": [[0, "0"], [10, "1"], [20, "0"]],
    "B1.out": [[0, "X"], [1, "0"], [11, "1"], [21, "0"]],
    "B2.out": [[0, "X"], [2, "0"], [12, "1"], [22, "0"]],
})

# A AND (NOT A): when A rises, the NOT is a tick late and the AND gives a one-tick pulse
c = C("Hazard")
a = c.add("switch", 2, 2, "A")
n = c.add("not", 6, 6, "N")
g = c.add("and", 10, 2, "G")
c.wire(a, "out", g, "in0")
c.wire(a, "out", n, "in")
c.wire(n, "out", g, "in1")
case("a hazard pulse", c, [{"at": 10, "set": {"A": 1}}, {"at": 20, "set": {"A": 0}}], 30, {
    "N.out": [[0, "X"], [1, "1"], [11, "0"], [21, "1"]],
    "G.out": [[0, "X"], [1, "0"], [11, "1"], [12, "0"]],
})

# A clock toggles every half period
c = C("Clock")
k = c.add("clock", 2, 2, "CLK", period=4)
c.add("led", 8, 2, "L")
c.wire(k, "out", 2, "in")
case("a clock", c, [], 9, {"CLK.out": [[0, "0"], [2, "1"], [4, "0"], [6, "1"], [8, "0"]]})

# A bus keeps its value until it changes
c = C("Bus")
n = c.add("input_pin", 2, 2, "N", width=4)
p = c.add("probe", 10, 2, "P", width=4)
c.wire(n, "out", p, "in")
case("a bus", c, [{"at": 3, "set": {"N": 5}}, {"at": 6, "set": {"N": 5}}, {"at": 8, "set": {"N": 10}}], 12, {
    "N.out": [[0, "0000"], [3, "0101"], [8, "1010"]],
})

out = ROOT / "tests" / "recorder_cases.json"
out.write_text(json.dumps({"about": __doc__.strip().splitlines()[0], "cases": cases}, indent=1, ensure_ascii=False)
               + "\n", encoding="utf-8", newline="\n")
print(f"{len(cases)} cases written to {out}")
