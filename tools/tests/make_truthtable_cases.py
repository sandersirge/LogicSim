"""Writes tests/truthtable_cases.json: small circuits and the truth tables and expressions they
should give. Run by tests/truthtable_test.cpp and web/engine-tests/truth-table.spec.ts.

    python tools/tests/make_truthtable_cases.py
"""
import itertools
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "lessons"))
from common import C  # noqa: E402

cases = []


def text_table(names_in, names_out, rows):
    """The table as formatTable(Text, Binary) writes it: rows are (input strings, output strings)."""
    header = names_in + names_out
    cells = [list(i) + list(o) for i, o in rows]
    widths = [max([len(h)] + [len(r[k]) for r in cells]) for k, h in enumerate(header)]

    def line(values):
        out = ""
        for k, v in enumerate(values):
            out += ("" if k == 0 else " | " if k == len(names_in) else "  ") + v.ljust(widths[k])
        return out.rstrip() + "\n"
    return line(header) + "".join(line(r) for r in cells)


def case(name, circuit, inputs, outputs, function=None, widths_in=None, widths_out=None, expressions=None,
         error="", sequential=False, rows=None):
    widths_in = widths_in or [1] * len(inputs)
    widths_out = widths_out or [1] * len(outputs)
    c = {"name": name, "document": {"format": "logicsim", "version": 1, **circuit.doc()}}
    if error:
        c["error"] = error
    else:
        c["inputs"], c["outputs"], c["sequential"] = inputs, outputs, sequential
        if rows is None:
            rows = []
            for values in itertools.product(*[range(1 << w) for w in widths_in]):
                out = function(*values)
                out = out if isinstance(out, tuple) else (out,)
                rows.append(([format(v, f"0{w}b") for v, w in zip(values, widths_in)],
                             [format(v, f"0{w}b") if v is not None else "X" * w for v, w in zip(out, widths_out)]))
        c["text"] = text_table(inputs, outputs, rows)
        c["expressions"] = expressions or []
    cases.append(c)


def gate2(kind, name, function, expression):
    c = C(name)
    a, b = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B")
    g = c.add(kind, 8, 3)
    y = c.add("led", 14, 4, "Y")
    c.wire(a, "out", g, "in0")
    c.wire(b, "out", g, "in1")
    c.wire(g, "out", y, "in")
    case(name, c, ["A", "B"], ["Y"], function, expressions=[expression])


gate2("and", "AND", lambda a, b: a & b, "Y = A·B")
gate2("or", "OR", lambda a, b: a | b, "Y = A + B")
gate2("xor", "XOR", lambda a, b: a ^ b, "Y = A·B' + A'·B")
gate2("nand", "NAND", lambda a, b: 1 - (a & b), "Y = A' + B'")

# Majority of three from AND and OR gates
c = C("Majority")
a, b, s = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B"), c.add("switch", 2, 10, "C")
g1, g2, g3 = c.add("and", 10, 2), c.add("and", 10, 6), c.add("and", 10, 10)
o = c.add("or", 18, 5, inputs=3)
m = c.add("led", 24, 6, "M")
for g, (x, y) in zip((g1, g2, g3), ((a, b), (a, s), (b, s))):
    c.wire(x, "out", g, "in0")
    c.wire(y, "out", g, "in1")
for i, g in enumerate((g1, g2, g3)):
    c.wire(g, "out", o, f"in{i}")
c.wire(o, "out", m, "in")
case("majority", c, ["A", "B", "C"], ["M"], lambda a, b, x: int(a + b + x >= 2), expressions=["M = A·B + A·C + B·C"])

# A multiplexer: S picks A or B
c = C("Multiplexer")
a, b, s = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B"), c.add("switch", 2, 10, "S")
mux = c.add("mux", 8, 3)
y = c.add("led", 14, 4, "Y")
c.wire(a, "out", mux, "d0")
c.wire(b, "out", mux, "d1")
c.wire(s, "out", mux, "sel")
c.wire(mux, "out", y, "in")
case("multiplexer", c, ["A", "B", "S"], ["Y"], lambda a, b, x: b if x else a, expressions=["Y = A·S' + B·S"])

# Always 0: A and not A; two outputs, one of them unlabelled
c = C("Contradiction")
a = c.add("switch", 2, 2, "A")
n = c.add("not", 6, 6)
g = c.add("and", 10, 2)
y = c.add("led", 16, 3, "Y")
z = c.add("led", 16, 8)
c.wire(a, "out", g, "in0")
c.wire(a, "out", n, "in")
c.wire(n, "out", g, "in1")
c.wire(g, "out", y, "in")
c.wire(n, "out", z, "in")
case("a constant and an unlabelled output", c, ["A"], ["Y", f"LED {z}"], lambda x: (0, 1 - x),
     expressions=["Y = 0", f"LED {z} = A'"])

# Buses: a 2-bit input pin through a probe, and its low bit on an LED
c = C("Bus")
n = c.add("input_pin", 2, 2, "N", width=2)
p = c.add("probe", 10, 2, "P", width=2)
c.wire(n, "out", p, "in")
case("a 2-bit input", c, ["N"], ["P"], lambda x: x, widths_in=[2], widths_out=[2])

# An unconnected output reads X
c = C("Open")
a = c.add("switch", 2, 2, "A")
y = c.add("led", 10, 2, "Y")
case("an output with nothing on it", c, ["A"], ["Y"], lambda x: None, expressions=["Y = 0"])

# A NAND fed back to itself oscillates while EN is 1
c = C("Oscillator")
en = c.add("switch", 2, 2, "EN")
g = c.add("nand", 8, 2)
y = c.add("led", 14, 3, "Y")
c.wire(en, "out", g, "in0")
c.wire(g, "out", g, "in1", (12, 3), (12, 0), (6, 0), (6, 3))
c.wire(g, "out", y, "in")
case("an oscillator", c, ["EN"], ["Y"], rows=[(["0"], ["1"]), (["1"], ["~"])], expressions=["Y = 1"])

# A D flip-flop stores: the table depends on the order of the rows
c = C("Flip-flop")
d, clk = c.add("switch", 2, 2, "D"), c.add("switch", 2, 6, "CLK")
ff = c.add("d_flip_flop", 8, 2)
q = c.add("led", 14, 3, "Q")
c.wire(d, "out", ff, "D")
c.wire(clk, "out", ff, "CLK")
c.wire(ff, "Q", q, "in")
# Rows in order: D=0 CLK=0 (Q starts at 0), 0 1 (stores 0), 1 0, 1 1 (stores 1)
case("a flip-flop", c, ["D", "CLK"], ["Q"], rows=[(["0", "0"], ["0"]), (["0", "1"], ["0"]), (["1", "0"], ["0"]),
                                                (["1", "1"], ["1"])],
     sequential=True, expressions=["Q = D·CLK"])

# Errors
c = C("Wide")
n = c.add("input_pin", 2, 2, "N", width=17)
p = c.add("probe", 12, 2, "P", width=17)
c.wire(n, "out", p, "in")
case("too many input bits", c, [], [], error="The inputs have 17 bits together; a table can have at most 16 (65536 rows)")
c = C("No inputs")
c.add("led", 2, 2, "Y")
case("no inputs", c, [], [], error="The circuit has no inputs: add switches, buttons or input pins")
c = C("No outputs")
c.add("switch", 2, 2, "A")
case("no outputs", c, [], [], error="The circuit has no outputs: add LEDs, output pins or probes")

minimise = [
    {"n": 2, "ones": [], "dontCares": [], "names": ["A", "B"], "text": "0"},
    {"n": 2, "ones": [0, 1, 2, 3], "dontCares": [], "names": ["A", "B"], "text": "1"},
    {"n": 3, "ones": [1, 3, 5, 7], "dontCares": [], "names": ["A", "B", "C"], "text": "C"},
    # Seven-segment segment a for 0-9, 10-15 don't care
    {"n": 4, "ones": [0, 2, 3, 5, 6, 7, 8, 9], "dontCares": [10, 11, 12, 13, 14, 15],
     "names": ["D", "C", "B", "A"], "text": "D + C·A + C'·A' + B"},
]

out = ROOT / "tests" / "truthtable_cases.json"
out.write_text(json.dumps({"about": __doc__.strip().splitlines()[0], "cases": cases, "minimise": minimise},
                          indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
print(f"{len(cases)} cases written to {out}")
