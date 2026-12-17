"""Writes the lessons of LogicSim's course (lessons/*.json and lessons/course.json).

    python tools/lessons/make_lessons.py

Each lesson is built here with the helpers in common.py; lessons_test checks that every solution
passes its step's check and editor_test that no solution has wires of different signals on top of
each other. Pin positions (grid units, part at x, y facing east):
  switch / button / clock / constant: out (x+2, y+1)      led: in (x, y+1)
  2-input gate: in0 (x, y+1), in1 (x, y+3), out (x+4, y+2)  not / buffer: in (x, y+1), out (x+2, y+1)
  input pin of n bits: out (x+max(2,n), y+1)                 output pin, probe: in (x, y+1)
  splitter of n bits: in (x, y+1), bit i (x+2, y+1+i)        merger: bit i (x, y+1+i), out (x+2, y+1)
  d flip-flop: D (x, y+1), CLK (x, y+3), Q (x+4, y+1)        t flip-flop: T (x, y+1), CLK (x, y+3)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import C, Lesson, all_of, chip, connected, has, save, sequence, table, watch, without  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "examples"))
import make_cpu  # noqa: E402

RED, YELLOW, GREEN, BLUE = "#ff3c32", "#ffd030", "#30e060", "#40a0ff"
lessons = []


def lesson(*args, **kwargs):
    l = Lesson(*args, **kwargs)
    lessons.append(l)
    return l


# ======================================================================================= Chips

def half_adder_chip():
    h = C("Half adder")
    a, b = h.add("input_pin", 0, 2, "A"), h.add("input_pin", 0, 6, "B")
    s, c = h.add("output_pin", 18, 2, "S"), h.add("output_pin", 18, 8, "C")
    x, n = h.add("xor", 8, 1), h.add("and", 8, 7)
    h.wire(a, "out", x, "in0")
    h.wire(b, "out", x, "in1")
    h.wire(a, "out", n, "in0", (5, 3), (5, 8))
    h.wire(b, "out", n, "in1", (4, 7), (4, 10))
    h.wire(x, "out", s, "in")
    h.wire(n, "out", c, "in", (14, 9))
    return chip(h, "#3a6ea5", "S = A xor B, C = A and B")


def full_adder_chip():
    f = C("Full adder")
    f.use_chip("Half adder", half_adder_chip())
    a, b, cin = f.add("input_pin", 0, 2, "A"), f.add("input_pin", 0, 4, "B"), f.add("input_pin", 0, 10, "Cin")
    s, cout = f.add("output_pin", 34, 4, "S"), f.add("output_pin", 34, 10, "Cout")
    h1 = f.add("chip", 6, 2, chip="Half adder")   # A (6,3) B (6,4) S (12,3) C (12,4)
    h2 = f.add("chip", 16, 4, chip="Half adder")  # A (16,5) B (16,6) S (22,5) C (22,6)
    o = f.add("or", 26, 9)                        # in0 (26,10) in1 (26,12) out (30,11)
    f.wire(a, "out", h1, "A")
    f.wire(b, "out", h1, "B", (5, 5), (5, 4))
    f.wire(h1, "S", h2, "A")
    f.wire(cin, "out", h2, "B", (14, 11), (14, 6))
    f.wire(h2, "S", s, "in")
    f.wire(h1, "C", o, "in0", (13, 4), (13, 8), (24, 8), (24, 10))
    f.wire(h2, "C", o, "in1", (25, 6), (25, 12))
    f.wire(o, "out", cout, "in")
    return chip(f, "#4a7a55", "S and Cout of A + B + Cin")


def adder4_chip():
    d = C("4-bit adder")
    d.use_chip("Full adder", full_adder_chip())
    a = d.add("input_pin", 0, 2, "A", width=4)
    b = d.add("input_pin", 0, 12, "B", width=4)
    cin = d.add("input_pin", 0, 30, "Cin")
    s = d.add("output_pin", 44, 2, "S", width=4)
    cout = d.add("output_pin", 44, 30, "Cout")
    sa, sb = d.add("splitter", 7, 2, width=4), d.add("splitter", 7, 12, width=4)
    m = d.add("merger", 38, 2, width=4)
    d.wire(a, "out", sa, "in")
    d.wire(b, "out", sb, "in")
    carry, carry_pin = cin, "out"
    for i in range(4):
        fa = d.add("chip", 24, 2 + 7 * i, chip="Full adder")
        d.wire(sa, str(i), fa, "A")
        d.wire(sb, str(i), fa, "B")
        d.wire(carry, carry_pin, fa, "Cin")
        d.wire(fa, "S", m, str(i))
        carry, carry_pin = fa, "Cout"
    d.wire(m, "out", s, "in")
    d.wire(carry, carry_pin, cout, "in")
    return chip(d, "#6a4a8a", "S = A + B + Cin, Cout: the carry out of bit 3")


# ============================================================================ 1. Signals and gates

def first_circuit():
    c = C("Your first circuit")
    a, y = c.add("switch", 2, 2, "A"), c.add("led", 12, 2, "Y")
    l = lesson("first-circuit", "Your first circuit", "A switch, an LED and a wire: how signals travel.", 1, c)
    l.read("Signals", "In a digital circuit every wire carries a signal that is either 0 (off) or 1 (on).\n\n"
           "On the left is a switch called A, on the right an LED called Y. The switch sends a signal out of its "
           "pin on the right; the LED lights up when the signal on its pin is 1.")
    c.wire(a, "out", y, "in")
    l.task("Draw a wire", "Press on the small dot on the right side of switch A (its output pin), drag to the dot "
           "on the left side of LED Y and let go. That is a wire.", connected("A", "Y"), c,
           ["The pins are the small dots on the edges of the parts.",
            "Start the drag exactly on the switch's pin; a ring appears around a pin when the mouse is over it.",
            "Drag from the right edge of A to the left edge of Y."])
    l.task("Flip the switch", "Click the switch to turn it on and off. The wire turns bright green when it carries "
           "a 1 and dark green when it carries a 0, and the LED follows.\n\nPress Check when Y lights up exactly "
           "when A is on.", table(["A"], ["Y"], lambda a: a), c,
           ["Click on the switch itself, not on its pin.", "The LED should simply copy the switch."])


def and_gate():
    c = C("The AND gate")
    a, b, y = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B"), c.add("led", 16, 4, "Y")
    l = lesson("and-gate", "The AND gate", "An output that is 1 only when both inputs are 1.", 1, c)
    g = c.add("and", 9, 3)
    l.task("Place an AND gate", "A gate computes an output from its inputs. The AND gate's output is 1 only when "
           "all of its inputs are 1.\n\nClick AND in the toolbox on the left, then click on the grid between the "
           "switches and the LED.", has("and"), c,
           ["The toolbox is the list of parts on the left; AND is the first button under Gates.",
            "After clicking AND in the toolbox, click once on the grid to put it down."])
    c.wire(a, "out", g, "in0")
    c.wire(b, "out", g, "in1")
    c.wire(g, "out", y, "in")
    l.task("Wire it up", "Wire switch A and switch B to the two inputs on the left of the gate, and the gate's "
           "output on the right to LED Y. Then try all four combinations of the switches.\n\n"
           "| A | B | Y |\n|---|---|---|\n| 0 | 0 | 0 |\n| 0 | 1 | 0 |\n| 1 | 0 | 0 |\n| 1 | 1 | 1 |",
           table(["A", "B"], ["Y"], lambda a, b: a & b), c,
           ["The gate has two input pins on its left side and one output pin on its right.",
            "Three wires: A to the top input, B to the bottom input, the output to Y.",
            "Y should light up only when both switches are on."])


def or_not():
    c = C("OR and NOT")
    a, b = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B")
    y, z = c.add("led", 16, 4, "Y"), c.add("led", 16, 10, "Z", color=BLUE)
    l = lesson("or-not", "OR and NOT", "An output that is 1 when any input is 1, and one that turns a signal around.",
               1, c)
    g = c.add("or", 9, 3)
    c.wire(a, "out", g, "in0")
    c.wire(b, "out", g, "in1")
    c.wire(g, "out", y, "in")
    l.task("The OR gate", "The OR gate's output is 1 when at least one of its inputs is 1.\n\nPlace an OR gate, "
           "wire A and B to its inputs and its output to LED Y.", table(["A", "B"], ["Y"], lambda a, b: a | b), c,
           ["OR is next to AND in the toolbox.", "Y should be off only when both switches are off."])
    n = c.add("not", 9, 10)
    c.wire(a, "out", n, "in", (5, 3), (5, 11))
    c.wire(n, "out", z, "in")
    l.task("The NOT gate", "The NOT gate has one input and turns it around: 0 becomes 1 and 1 becomes 0.\n\n"
           "Place a NOT gate and make the blue LED Z show the opposite of switch A. Switch A can drive both gates: "
           "draw a second wire from its pin, or drag a branch off the wire it already has.",
           all_of(table(["A"], ["Z"], lambda a: 1 - a), table(["A", "B"], ["Y"], lambda a, b: a | b)), c,
           ["NOT is under Gates in the toolbox; it is the small triangle with a circle at its tip.",
            "One output can feed many inputs: start another wire at A's pin.", "Z is on when A is off."])


def branches():
    c = C("One signal, many places")
    a, b = c.add("switch", 2, 2, "A"), c.add("switch", 2, 10, "B")
    y, z = c.add("led", 22, 4, "Y"), c.add("led", 22, 10, "Z", color=BLUE)
    l = lesson("branches", "One signal, many places", "One output can drive many inputs: branches and junctions.", 1, c)
    l.read("Branches", "An output can drive as many inputs as you like. To split a wire, press on the middle of it "
           "and drag: the new wire starts where you pressed, and a dot shows where it splits.\n\n"
           "Wires of different signals must not run on top of each other: they would look connected but are not. "
           "LogicSim marks such places in orange.")
    g, o = c.add("and", 12, 3), c.add("or", 12, 9)
    c.wire(a, "out", g, "in0")
    c.wire(a, "out", o, "in0")
    c.wire(b, "out", g, "in1", (6, 11), (6, 6))
    c.wire(b, "out", o, "in1")
    c.wire(g, "out", y, "in")
    c.wire(o, "out", z, "in")
    l.task("Two gates, the same inputs", "Make Y show A AND B and Z show A OR B. Both gates need both switches, so "
           "each switch drives two inputs.",
           all_of(table(["A", "B"], ["Y", "Z"], lambda a, b: (a & b, a | b))), c,
           ["Place an AND gate for Y and an OR gate for Z.",
            "Wire A to the AND gate first, then drag a branch from the middle of that wire to the OR gate.",
            "If a wire turns orange it lies on top of another signal: move one of them."])


def unknown_and_delay():
    c = C("Unknown values and delays")
    a, y = c.add("switch", 2, 4, "A"), c.add("led", 24, 4, "Y")
    c.show(a, "out")
    c.show(y, "in")
    l = lesson("unknown-and-delay", "Unknown values and delays",
               "Why some wires are blue, and how a signal takes time to travel.", 1, c)
    l.read("Unknown: X", "Besides 0 and 1 there is a third value: X, unknown. A wire that nothing drives yet is X, and "
           "it is drawn blue. LED Y is not connected, so it reads X.\n\nGates pass X on when it matters: NOT X is X, "
           "but 0 AND X is still 0, because one 0 is enough for AND.")
    n1, n2, n3 = c.add("not", 8, 4), c.add("not", 13, 4), c.add("not", 18, 4)
    c.wire(a, "out", n1, "in")
    c.wire(n1, "out", n2, "in")
    c.wire(n2, "out", n3, "in")
    c.wire(n3, "out", y, "in")
    l.task("A chain of NOT gates", "Put three NOT gates in a row between A and Y and wire them one after another. "
           "Three times the opposite is the opposite: Y should be on when A is off.",
           all_of(has("not", count=3), table(["A"], ["Y"], lambda a: 1 - a)), c,
           ["Place the three NOT gates in a line from left to right.",
            "Wire A to the first gate, each gate's output to the next gate's input, and the last one to Y."])
    l.read("Gate delays", "Every gate takes a moment to react: its delay, one tick unless you change it in the "
           "properties. Drag the speed slider in the toolbar down to about 2 ticks per second and flip A: the "
           "change hops from gate to gate.\n\nThe timing diagram under the canvas (View > Timing diagram) draws A "
           "and Y over time: Y follows A three ticks later. Point at it to read the tick, click twice to measure "
           "the time between two changes. Right-click any wire to add it there too.\n\nDelays are why circuits have a top speed, and why the order in "
           "which signals arrive can matter, as you will see with flip-flops.")


# ============================================================================ 2. Combining gates

def nand_nor():
    c = C("NAND and NOR")
    a, b = c.add("switch", 2, 2, "A"), c.add("switch", 2, 10, "B")
    y, z = c.add("led", 22, 4, "Y"), c.add("led", 22, 10, "Z", color=BLUE)
    l = lesson("nand-nor", "NAND and NOR", "AND and OR with the output turned around.", 1, c)
    g = c.add("nand", 12, 3)
    c.wire(a, "out", g, "in0")
    c.wire(b, "out", g, "in1", (6, 11), (6, 6))
    c.wire(g, "out", y, "in")
    l.task("NAND", "NAND means NOT AND: its output is 0 only when all inputs are 1. The small circle at its output "
           "is the NOT.\n\nMake Y show A NAND B.", table(["A", "B"], ["Y"], lambda a, b: 1 - (a & b)), c,
           ["NAND is under Gates, next to NOT.", "Y should be off only when both switches are on."])
    o = c.add("nor", 12, 9)
    c.wire(a, "out", o, "in0")
    c.wire(b, "out", o, "in1")
    c.wire(o, "out", z, "in")
    l.task("NOR", "NOR means NOT OR: its output is 1 only when all inputs are 0.\n\nMake Z show A NOR B.",
           all_of(table(["A", "B"], ["Y", "Z"], lambda a, b: (1 - (a & b), 1 - (a | b)))), c,
           ["NOR is in the toolbox next to NAND.", "Z should be on only when both switches are off."])


def nand_only():
    c = C("Everything from NAND")
    a1, n = c.add("switch", 2, 2, "A1"), c.add("led", 24, 2, "N")
    a2, b2, y = c.add("switch", 2, 8, "A2"), c.add("switch", 2, 12, "B2"), c.add("led", 32, 10, "Y")
    a3, b3, z = c.add("switch", 2, 17, "A3"), c.add("switch", 2, 23, "B3"), c.add("led", 32, 20, "Z", color=BLUE)
    l = lesson("nand-only", "Everything from NAND", "NOT, AND and OR built only from NAND gates.", 2, c)
    l.read("A universal gate", "NAND is universal: any circuit at all can be built from NAND gates alone. Chips used "
           "to be made like that, with one kind of gate copied many times.\n\nIn this lesson you may only use NAND "
           "gates. Each row of switches gets its own little circuit.")
    only_nand = without("and", "or", "not", "nor", "xor", "xnor", "buffer")
    g = c.add("nand", 12, 1)
    c.wire(a1, "out", g, "in0")
    c.wire(a1, "out", g, "in1")
    c.wire(g, "out", n, "in")
    l.task("NOT from NAND", "When both inputs of a NAND are the same signal, it is a NOT gate. Make N the opposite "
           "of A1 with one NAND gate.", all_of(table(["A1"], ["N"], lambda a: 1 - a), only_nand), c,
           ["Wire A1 to both inputs of the NAND gate.", "1 NAND 1 is 0, and 0 NAND 0 is 1."])
    g1, g2 = c.add("nand", 12, 9), c.add("nand", 22, 9)
    c.wire(a2, "out", g1, "in0")
    c.wire(b2, "out", g1, "in1")
    c.wire(g1, "out", g2, "in0")
    c.wire(g1, "out", g2, "in1")
    c.wire(g2, "out", y, "in")
    l.task("AND from NAND", "AND is NAND followed by NOT. Make Y show A2 AND B2 with two NAND gates.",
           all_of(table(["A2", "B2"], ["Y"], lambda a, b: a & b), only_nand), c,
           ["The first NAND gets A2 and B2.", "The second NAND is a NOT: both its inputs come from the first."])
    na, nb, g3 = c.add("nand", 10, 16), c.add("nand", 10, 22), c.add("nand", 22, 19)
    c.wire(a3, "out", na, "in0")
    c.wire(a3, "out", na, "in1")
    c.wire(b3, "out", nb, "in0")
    c.wire(b3, "out", nb, "in1")
    c.wire(na, "out", g3, "in0")
    c.wire(nb, "out", g3, "in1")
    c.wire(g3, "out", z, "in")
    l.task("OR from NAND", "A OR B is the same as NOT A NAND NOT B. Make Z show A3 OR B3 with three NAND gates.",
           all_of(table(["A3", "B3"], ["Z"], lambda a, b: a | b), only_nand), c,
           ["Turn A3 and B3 around first, each with a NAND used as NOT.",
            "Then one more NAND of the two turned-around signals.",
            "Z is off only when both A3 and B3 are off."])


def xor_from_gates():
    c = C("XOR from basic gates")
    a, b, y = c.add("switch", 2, 2, "A"), c.add("switch", 2, 14, "B"), c.add("led", 34, 8, "Y")
    l = lesson("xor-from-gates", "XOR from basic gates", "Exclusive or: one or the other, but not both.", 2, c)
    l.read("Exclusive or", "XOR is 1 when its inputs differ:\n\n| A | B | A XOR B |\n|---|---|---|\n| 0 | 0 | 0 |\n"
           "| 0 | 1 | 1 |\n| 1 | 0 | 1 |\n| 1 | 1 | 0 |\n\nIt is 1 when (A and not B) or (not A and B). Build it "
           "from AND, OR and NOT; the XOR gate itself is not allowed here.")
    na, nb = c.add("not", 9, 6), c.add("not", 9, 10)
    g1, g2, o = c.add("and", 16, 2), c.add("and", 16, 12), c.add("or", 25, 7)
    c.wire(a, "out", na, "in", (6, 3), (6, 7))
    c.wire(b, "out", nb, "in", (6, 15), (6, 11))
    c.wire(a, "out", g1, "in0")
    c.wire(nb, "out", g1, "in1", (13, 11), (13, 5))
    c.wire(na, "out", g2, "in0", (14, 7), (14, 13))
    c.wire(b, "out", g2, "in1")
    c.wire(g1, "out", o, "in0")
    c.wire(g2, "out", o, "in1")
    c.wire(o, "out", y, "in")
    l.task("Build XOR", "Make Y show A XOR B with two NOT gates, two AND gates and an OR gate.",
           all_of(table(["A", "B"], ["Y"], lambda a, b: a ^ b), without("xor", "xnor")), c,
           ["One AND gate gets A and NOT B, the other NOT A and B.",
            "The OR gate combines the two AND gates.",
            "Y should be on when exactly one switch is on."])


def de_morgan():
    c = C("De Morgan's laws")
    a, b, y = c.add("switch", 2, 2, "A"), c.add("switch", 2, 10, "B"), c.add("led", 24, 6, "Y")
    l = lesson("de-morgan", "De Morgan's laws", "Turning AND into OR (and back) by inverting.", 2, c)
    l.read("Two laws", "Augustus De Morgan noticed two rules:\n\nNOT (A AND B) = (NOT A) OR (NOT B)\n\n"
           "NOT (A OR B) = (NOT A) AND (NOT B)\n\nIn words: invert the inputs, swap AND and OR, and invert the "
           "output. They let you change one kind of gate into the other.")
    na, nb, o = c.add("not", 9, 2), c.add("not", 9, 10), c.add("or", 16, 5)
    c.wire(a, "out", na, "in")
    c.wire(b, "out", nb, "in")
    c.wire(na, "out", o, "in0")
    c.wire(nb, "out", o, "in1")
    c.wire(o, "out", y, "in")
    l.task("NAND without NAND", "Make Y show A NAND B (that is NOT (A AND B)) using two NOT gates and an OR gate, "
           "with no AND or NAND.",
           all_of(table(["A", "B"], ["Y"], lambda a, b: 1 - (a & b)), without("and", "nand")), c,
           ["Following the first law: invert A and invert B, then OR them.",
            "Y is off only when both switches are on, like a NAND."])


def mux_from_gates():
    c = C("A multiplexer from gates")
    d0, d1, s = c.add("switch", 2, 2, "D0"), c.add("switch", 2, 8, "D1"), c.add("switch", 2, 16, "S")
    y = c.add("led", 36, 8, "Y")
    l = lesson("mux-from-gates", "A multiplexer from gates", "A switch that chooses which signal gets through.", 3, c)
    l.read("Choosing", "A multiplexer (mux) passes one of its inputs on, chosen by a select signal: when S is 0, Y "
           "follows D0; when S is 1, Y follows D1.\n\nY = (D0 AND NOT S) OR (D1 AND S)\n\nBuild it from gates; "
           "the Multiplexer part itself is not allowed here.")
    ns = c.add("not", 8, 13)
    g0, g1, o = c.add("and", 16, 2), c.add("and", 16, 9), c.add("or", 24, 7)
    c.wire(s, "out", ns, "in")
    c.wire(d0, "out", g0, "in0")
    c.wire(ns, "out", g0, "in1", (13, 14), (13, 5))
    c.wire(d1, "out", g1, "in0")
    c.wire(s, "out", g1, "in1", (12, 17), (12, 12))
    c.wire(g0, "out", o, "in0")
    c.wire(g1, "out", o, "in1")
    c.wire(o, "out", y, "in")
    l.task("Build the multiplexer", "Make Y follow D0 when S is off and D1 when S is on.",
           all_of(table(["S", "D1", "D0"], ["Y"], lambda s, d1, d0: d1 if s else d0), without("mux")), c,
           ["One AND gate lets D0 through when S is 0 (it gets D0 and NOT S).",
            "The other lets D1 through when S is 1 (it gets D1 and S).",
            "An OR gate joins the two AND gates into Y."])


# ============================================================================ 3. Numbers and buses

def binary():
    c = C("Counting in binary")
    bits = [c.add("switch", 2, 2 + 3 * i, f"B{i}") for i in range(4)]
    v = c.add("probe", 20, 2, "V", width=4)
    h = c.add("hex_display", 20, 6)
    l = lesson("binary", "Counting in binary", "Four switches make a number from 0 to 15.", 1, c, locked=bits + [v])
    l.read("Place values", "In binary every bit is worth twice the one before it:\n\n| bit | B3 | B2 | B1 | B0 |\n"
           "|---|---|---|---|---|\n| worth | 8 | 4 | 2 | 1 |\n\nSo 1011 is 8 + 2 + 1 = 11. Four bits count from 0 "
           "to 15; the hex digit shows the same number as 0-9 and A-F.")
    m = c.add("merger", 12, 2, width=4)
    c.wire(bits[0], "out", m, "0")
    c.wire(bits[1], "out", m, "1", (6, 6), (6, 4))
    c.wire(bits[2], "out", m, "2", (8, 9), (8, 5))
    c.wire(bits[3], "out", m, "3", (10, 12), (10, 6))
    c.wire(m, "out", v, "in")
    c.wire(m, "out", h, "in")
    l.task("Make a bus", "A merger joins single wires into a bus, a wire that carries several bits; buses are drawn "
           "thicker. Place a Merger (under Wiring), wire B0 to its top input (bit 0) up to B3 at its bottom, and "
           "its output to the probe V and the hex digit.",
           table(["B3", "B2", "B1", "B0"], ["V"], lambda b3, b2, b1, b0: 8 * b3 + 4 * b2 + 2 * b1 + b0), c,
           ["The merger's inputs are numbered 0 to 3 from the top: bit 0 is worth 1.",
            "Its output on the right carries all four bits: wire it to V.",
            "Try 1011 on the switches: V should say 11."])


def splitting():
    c = C("Splitting a bus")
    n = c.add("input_pin", 2, 3, "N", width=4, value=6)
    leds = [c.add("led", 16, 2 + 3 * i, f"L{i}") for i in range(4)]
    l = lesson("splitting", "Splitting a bus", "Taking a number apart into its bits.", 2, c)
    sp = c.add("splitter", 9, 3, width=4)
    c.wire(n, "out", sp, "in")
    c.wire(sp, "0", leds[0], "in", (15, 4), (15, 3))
    c.wire(sp, "1", leds[1], "in", (14, 5), (14, 6))
    c.wire(sp, "2", leds[2], "in", (13, 6), (13, 9))
    c.wire(sp, "3", leds[3], "in", (12, 7), (12, 12))
    l.task("Split it", "N is a 4-bit input pin: click its digits to change them. A splitter does the opposite of a "
           "merger: it takes a bus apart. Place a Splitter, wire N to it and each bit to its LED: bit 0 to L0, up "
           "to bit 3 to L3.",
           table(["N"], ["L0", "L1", "L2", "L3"], lambda v: (v & 1, v >> 1 & 1, v >> 2 & 1, v >> 3), {"N": 4}), c,
           ["The splitter's outputs are numbered from the top: 0 is the lowest bit.",
            "L0 shows bit 0 (worth 1) and L3 bit 3 (worth 8).",
            "With N = 0110 (six), L1 and L2 light up."])


def decoder():
    c = C("A decoder")
    s = c.add("input_pin", 2, 4, "S", width=2)
    leds = [c.add("led", 20, 2 + 3 * i, f"Y{i}") for i in range(4)]
    l = lesson("decoder", "A decoder", "One output for each number: the basis of memory addresses.", 2, c)
    d = c.add("decoder", 10, 2, selectBits=2)
    c.wire(s, "out", d, "sel")
    c.wire(d, "o0", leds[0], "in")
    c.wire(d, "o1", leds[1], "in", (17, 4), (17, 6))
    c.wire(d, "o2", leds[2], "in", (16, 6), (16, 9))
    c.wire(d, "o3", leds[3], "in", (15, 7), (15, 12))
    l.task("Decode a number", "A decoder turns a number into one active line: with S = 2, only output 2 is 1. Place "
           "a Decoder (under Plexers), set its Select bits to 2 in the properties, and wire S to it and outputs 0 "
           "to 3 to Y0 to Y3.",
           table(["S"], ["Y0", "Y1", "Y2", "Y3"], lambda v: tuple(int(v == i) for i in range(4)), {"S": 2}), c,
           ["Select a part to see its properties on the right; Select bits sets how many inputs it decodes.",
            "Output 0 is the top one.", "Exactly one LED is on at a time."])
    l.read("Where decoders are used", "Memory chips use decoders to pick one row out of many from an address; the "
           "same idea picks a register in a CPU or a segment pattern for a display.")


def tunnels():
    c = C("Tunnels")
    n = c.add("input_pin", 2, 4, "N", width=4, value=9)
    p = c.add("probe", 40, 14, "P", width=4)
    l = lesson("tunnels", "Tunnels", "Connecting far-away parts without a long wire.", 2, c)
    t1 = c.add("tunnel", 9, 4, width=4, text="N")
    t2 = c.add("tunnel", 32, 14, rotation=2, width=4, text="N")
    c.wire(n, "out", t1, "io")
    c.wire(t2, "io", p, "in")
    l.task("Through a tunnel", "Tunnels with the same name are connected, as if by an invisible wire. Place two "
           "Tunnels (under Wiring), give both the name N and Bits 4 in the properties, wire one to the input pin N "
           "and the other to the probe P.",
           all_of(has("tunnel", count=2), table(["N"], ["P"], lambda v: v, {"N": 4})), c,
           ["Select a tunnel to set its name and width in the properties.",
            "R turns a part: turn the second tunnel so its pin faces the probe.",
            "Both tunnels need the same name and 4 bits, like the bus they carry."])


# ================================================================================== 4. Arithmetic

def half_adder():
    c = C("The half adder")
    a, b = c.add("switch", 2, 2, "A"), c.add("switch", 2, 10, "B")
    s, cy = c.add("led", 22, 4, "S"), c.add("led", 22, 10, "C", color=YELLOW)
    l = lesson("half-adder", "The half adder", "Adding two bits: a sum and a carry.", 2, c)
    l.read("Adding bits", "Adding two bits gives a two-bit answer:\n\n| A | B | A + B | C | S |\n|---|---|---|---|---|\n"
           "| 0 | 0 | 0 | 0 | 0 |\n| 0 | 1 | 1 | 0 | 1 |\n| 1 | 0 | 1 | 0 | 1 |\n| 1 | 1 | 2 | 1 | 0 |\n\n"
           "S is the sum bit and C the carry, worth 2. Look at the columns: S is A XOR B, and C is A AND B.")
    x = c.add("xor", 12, 3)
    c.wire(a, "out", x, "in0")
    c.wire(b, "out", x, "in1", (6, 11), (6, 6))
    c.wire(x, "out", s, "in")
    l.task("The sum", "Make S the sum bit of A + B.", table(["A", "B"], ["S"], lambda a, b: a ^ b), c,
           ["S is 1 when exactly one of A and B is 1.", "That is an XOR gate."])
    g = c.add("and", 12, 9)
    c.wire(a, "out", g, "in0")
    c.wire(b, "out", g, "in1")
    c.wire(g, "out", cy, "in")
    l.task("The carry", "Make C the carry of A + B.", table(["A", "B"], ["S", "C"], lambda a, b: (a ^ b, a & b)), c,
           ["The carry is 1 only for 1 + 1.", "That is an AND gate, with the same inputs as the XOR."])


def full_adder():
    c = C("The full adder")
    a, b, cin = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B"), c.add("switch", 2, 14, "Cin")
    s, cout = c.add("led", 34, 6, "S"), c.add("led", 34, 14, "Cout", color=YELLOW)
    l = lesson("full-adder", "The full adder", "Adding three bits, so carries can be passed along.", 2, c)
    l.read("A carry in", "To add numbers of many bits, each column adds two bits and the carry from the column "
           "before: three bits. S = A XOR B XOR Cin, and there is a carry out when at least two of them are 1.")
    x1, x2 = c.add("xor", 10, 2), c.add("xor", 20, 5)
    c.wire(a, "out", x1, "in0")
    c.wire(b, "out", x1, "in1", (7, 7), (7, 5))
    c.wire(x1, "out", x2, "in0", (17, 4), (17, 6))
    c.wire(cin, "out", x2, "in1", (8, 15), (8, 8))
    c.wire(x2, "out", s, "in")
    l.task("The sum", "Make S = A XOR B XOR Cin with two XOR gates.",
           table(["A", "B", "Cin"], ["S"], lambda a, b, ci: a ^ b ^ ci), c,
           ["XOR A and B first, then XOR the result with Cin.", "S is 1 when an odd number of inputs are 1."])
    a1, a2, o = c.add("and", 20, 11), c.add("and", 20, 17), c.add("or", 28, 13)
    c.wire(x1, "out", a1, "in0", (17, 4), (17, 12))
    c.wire(cin, "out", a1, "in1", (8, 15), (8, 14))
    c.wire(a, "out", a2, "in0", (5, 3), (5, 18))
    c.wire(b, "out", a2, "in1", (6, 7), (6, 20))
    c.wire(a1, "out", o, "in0")
    c.wire(a2, "out", o, "in1")
    c.wire(o, "out", cout, "in")
    l.task("The carry out", "There is a carry out when A and B are both 1, or when exactly one of them is 1 and Cin "
           "is 1: Cout = (A AND B) OR ((A XOR B) AND Cin).",
           table(["A", "B", "Cin"], ["S", "Cout"], lambda a, b, ci: (a ^ b ^ ci, int(a + b + ci >= 2))), c,
           ["The first XOR's output (A XOR B) is needed again: branch it.",
            "One AND gate for A AND B, one for (A XOR B) AND Cin, an OR gate for both.",
            "Cout is 1 when at least two of the three inputs are 1."])


def adder_chips():
    c = C("Chips")
    c.use_chip("Half adder", half_adder_chip())
    a, b, cin = c.add("switch", 2, 2, "A"), c.add("switch", 2, 6, "B"), c.add("switch", 2, 12, "Cin")
    s, cout = c.add("led", 40, 6, "S"), c.add("led", 40, 13, "Cout", color=YELLOW)
    l = lesson("adder-chips", "Chips: a full adder from half adders",
               "Packing a circuit into a chip and using it twice.", 3, c)
    l.read("Chips", "A chip is a circuit packed into one part: its input pins and output pins become the chip's "
           "pins. This lesson comes with a Half adder chip; find it in the Chips section at the bottom of the "
           "toolbox, and double-click a placed chip to look inside.\n\nYou make your own chips by selecting a "
           "circuit with its input and output pins and clicking New chip from selection.")
    h1, h2, o = c.add("chip", 10, 2, chip="Half adder"), c.add("chip", 22, 6, chip="Half adder"), c.add("or", 32, 12)
    c.wire(a, "out", h1, "A")
    c.wire(b, "out", h1, "B", (7, 7), (7, 4))
    c.wire(h1, "S", h2, "A")
    c.wire(cin, "out", h2, "B", (8, 13), (8, 8))
    c.wire(h2, "S", s, "in")
    c.wire(h1, "C", o, "in0", (18, 4), (18, 13))
    c.wire(h2, "C", o, "in1")
    c.wire(o, "out", cout, "in")
    l.task("Two half adders", "A full adder is two half adders and an OR gate: the first adds A and B, the second "
           "adds Cin to that sum, and the OR gate joins the two carries. Build it with two Half adder chips.",
           all_of(has("chip", count=2, chip="Half adder"), without("xor"),
                  table(["A", "B", "Cin"], ["S", "Cout"], lambda a, b, ci: (a ^ b ^ ci, int(a + b + ci >= 2)))),
           c, ["The first chip gets A and B; its S goes to the second chip's A, and Cin to its B.",
               "S comes from the second chip's S.", "Cout is the first chip's C OR the second chip's C."])


def comparator():
    c = C("Are they equal?")
    a0, b0 = c.add("switch", 2, 2, "A0"), c.add("switch", 2, 6, "B0")
    a1, b1 = c.add("switch", 2, 12, "A1"), c.add("switch", 2, 16, "B1")
    eq = c.add("led", 28, 8, "EQ", color=GREEN)
    l = lesson("comparator", "Are they equal?", "Comparing two numbers bit by bit.", 2, c)
    x0, x1, g = c.add("xnor", 10, 2), c.add("xnor", 10, 12), c.add("and", 20, 7)
    c.wire(a0, "out", x0, "in0")
    c.wire(b0, "out", x0, "in1")
    c.wire(a1, "out", x1, "in0")
    c.wire(b1, "out", x1, "in1")
    c.wire(x0, "out", g, "in0")
    c.wire(x1, "out", g, "in1")
    c.wire(g, "out", eq, "in")
    l.task("Equal numbers", "A1 A0 and B1 B0 are two 2-bit numbers. Light EQ when they are equal: when A0 equals B0 "
           "and A1 equals B1. XNOR is 1 when its two inputs are equal.",
           table(["A1", "A0", "B1", "B0"], ["EQ"], lambda a1, a0, b1, b0: int(a1 == b1 and a0 == b0)), c,
           ["One XNOR gate compares A0 with B0, another A1 with B1.", "Both must say equal: AND them."])


def four_bit_adder():
    c = C("A 4-bit adder")
    c.use_chip("Full adder", full_adder_chip())
    a = c.add("input_pin", 2, 2, "A", width=4, value=5)
    b = c.add("input_pin", 2, 26, "B", width=4, value=3)
    s = c.add("probe", 38, 2, "S", width=4)
    cy = c.add("led", 34, 21, "C", color=YELLOW)
    l = lesson("four-bit-adder", "A 4-bit adder", "Four full adders in a row add two numbers from 0 to 15.", 3, c)
    sa, sb = c.add("splitter", 9, 2, width=4), c.add("splitter", 9, 26, width=4)
    zero = c.add("constant", 16, -1)
    m = c.add("merger", 32, 2, width=4)
    c.wire(a, "out", sa, "in")
    c.wire(b, "out", sb, "in")
    fas = [c.add("chip", 20, 2 + 6 * i, chip="Full adder") for i in range(4)]
    a_columns, b_columns, s_columns = [None, 12, 13, 14], [18, 17, 16, 15], [None, 29, 30, 31]
    for i, fa in enumerate(fas):
        y = 2 + 6 * i
        if i == 0:
            c.wire(sa, "0", fa, "A")
        else:
            c.wire(sa, str(i), fa, "A", (a_columns[i], 3 + i), (a_columns[i], y + 1))
        c.wire(sb, str(i), fa, "B", (b_columns[i], 27 + i), (b_columns[i], y + 2))
        if i == 0:
            c.wire(zero, "out", fa, "Cin", (19, 0), (19, 5))
        else:
            c.wire(fas[i - 1], "Cout", fa, "Cin", (28, y - 4), (28, y - 1), (19, y - 1), (19, y + 3))
        if i == 0:
            c.wire(fa, "S", m, "0")
        else:
            c.wire(fa, "S", m, str(i), (s_columns[i], y + 1), (s_columns[i], 3 + i))
    c.wire(fas[3], "Cout", cy, "in")
    c.wire(m, "out", s, "in")
    l.task("Add two numbers", "This lesson comes with a Full adder chip. Split A and B into bits, add each pair of "
           "bits with a full adder, pass each carry out to the next adder's carry in, and merge the sums into S. "
           "C shows the carry out of the last adder: the answer did not fit in 4 bits.\n\nThe first adder has no "
           "carry coming in: give it a Constant 0.",
           all_of(has("chip", count=4, chip="Full adder"),
                  table(["A", "B"], ["S", "C"], lambda x, y: ((x + y) & 15, (x + y) >> 4), {"A": 4, "B": 4})),
           c, ["Two splitters (A and B) and a merger (S), all 4 bits wide.",
               "Bit 0 of A and B goes to the first adder; its Cout goes to the next adder's Cin.",
               "An unconnected Cin is unknown (X) and makes the sum X: wire a Constant (0) to it."])


def subtraction():
    c = C("Subtraction")
    c.use_chip("4-bit adder", adder4_chip())
    a = c.add("input_pin", 2, 2, "A", width=4, value=9)
    b = c.add("input_pin", 2, 8, "B", width=4, value=3)
    d = c.add("probe", 36, 2, "D", width=4)
    l = lesson("subtraction", "Subtraction", "A - B is A plus the two's complement of B.", 3, c)
    l.read("Two's complement", "To subtract, add the negative. In 4 bits, -B is (NOT B) + 1, its two's complement: "
           "-3 is 1100 + 1 = 1101, and 9 + 1101 = 1 0110, which is 6 once the carry out is dropped.\n\n"
           "So A - B = A + (NOT B) + 1, and the + 1 can come in through the adder's carry in.")
    adder = c.add("chip", 20, 2, chip="4-bit adder")
    n = c.add("not", 12, 8, width=4)
    one = c.add("constant", 14, 12, value=1)
    c.wire(a, "out", adder, "A")
    c.wire(b, "out", n, "in")
    c.wire(n, "out", adder, "B")
    c.wire(one, "out", adder, "Cin")
    c.wire(adder, "S", d, "in")
    l.task("Build A - B", "Use the 4-bit adder chip from the toolbox's Chips section: A goes to its A, NOT B (a NOT "
           "gate with Bits set to 4) to its B, and a Constant 1 to Cin. D shows A - B.",
           all_of(has("chip", chip="4-bit adder"),
                  table(["A", "B"], ["D"], lambda x, y: (x - y) & 15, {"A": 4, "B": 4})),
           c, ["A NOT gate works on buses too: select it and set Bits to 4.",
               "A Constant is 0 when placed; set its Value to 1 in the properties.",
               "9 - 3 should show 6; 3 - 9 shows 10, which is -6 in two's complement."])


# ===================================================================================== 5. Memory

def sr_latch():
    c = C("The SR latch")
    r, s = c.add("switch", 2, 2, "R"), c.add("switch", 2, 11, "S")
    q, qn = c.add("led", 24, 3, "Q"), c.add("led", 24, 10, "Qn", color=YELLOW)
    l = lesson("sr-latch", "The SR latch", "Two gates that remember a bit by feeding each other.", 2, c)
    top, bottom = c.add("nor", 10, 2), c.add("nor", 10, 9)
    l.task("Two NOR gates", "Memory comes from feedback: gates whose outputs come back to their own inputs. Place two "
           "NOR gates, one above the other.", has("nor", count=2), c,
           ["NOR is under Gates.", "Put one gate between R and Q and the other between S and Qn."])
    c.wire(r, "out", top, "in0")
    c.wire(s, "out", bottom, "in1")
    c.wire(top, "out", q, "in")
    c.wire(bottom, "out", qn, "in")
    c.wire(bottom, "out", top, "in1", (16, 11), (16, 7), (8, 7), (8, 5))
    c.wire(top, "out", bottom, "in0", (17, 4), (17, 8), (9, 8), (9, 10))
    l.task("Cross them", "Wire R to the top gate and S to the bottom one; the top gate's output is Q, the bottom "
           "one's Qn. Then cross-couple them: each output also goes to the other gate's free input.\n\n"
           "At first Q is unknown (blue): nothing has decided it yet. Turn S on and off: Q becomes 1 and stays 1. "
           "Turn R on and off: Q becomes 0 and stays 0. The latch remembers.",
           sequence(["S", "R"], ["Q", "Qn"], [
               {"set": {"S": 1}, "expect": {"Q": 1, "Qn": 0}}, {"set": {"S": 0}, "expect": {"Q": 1, "Qn": 0}},
               {"set": {"R": 1}, "expect": {"Q": 0, "Qn": 1}}, {"set": {"R": 0}, "expect": {"Q": 0, "Qn": 1}},
               {"set": {"S": 1}, "expect": {"Q": 1}}]), c,
           ["The top gate's output goes to Q and to the bottom gate's top input.",
            "The bottom gate's output goes to Qn and to the top gate's bottom input.",
            "S (set) makes Q 1, R (reset) makes Q 0; with both off it keeps its value."])


def d_latch():
    c = C("The D latch")
    d, en = c.add("switch", 2, 2, "D"), c.add("switch", 2, 10, "EN")
    q = c.add("led", 30, 4, "Q")
    for part, pin in [(d, "out"), (en, "out"), (q, "in")]:
        c.show(part, pin)
    l = lesson("d-latch", "The D latch", "Store whatever is on D while EN is on.", 2, c)
    l.read("Setting with one wire", "An SR latch needs two inputs, and S and R must not both be 1. A D latch has one "
           "data input: while EN (enable) is 1, Q follows D; when EN goes to 0, Q keeps the last value.\n\n"
           "S = D AND EN and R = (NOT D) AND EN turn an SR latch into a D latch.\n\nThe timing diagram under the "
           "canvas shows D, EN and Q over time: once it works, Q copies D only while EN is high.")
    n, ga, gb = c.add("not", 8, 6), c.add("and", 12, 2), c.add("and", 12, 8)
    sr = c.add("sr_latch", 20, 4)
    c.wire(d, "out", n, "in", (6, 3), (6, 7))
    c.wire(d, "out", ga, "in0")
    c.wire(en, "out", ga, "in1", (7, 11), (7, 5))
    c.wire(n, "out", gb, "in0")
    c.wire(en, "out", gb, "in1")
    c.wire(ga, "out", sr, "S")
    c.wire(gb, "out", sr, "R")
    c.wire(sr, "Q", q, "in")
    l.task("Build it", "Use an SR latch part (under Flip-flops), two AND gates and a NOT gate: S = D AND EN, R = "
           "(NOT D) AND EN, and Q from the latch.",
           all_of(without("d_latch", "d_flip_flop"), sequence(["D", "EN"], ["Q"], [
               {"set": {"EN": 1, "D": 1}, "expect": {"Q": 1}}, {"set": {"D": 0}, "expect": {"Q": 0}},
               {"set": {"EN": 0}, "expect": {"Q": 0}}, {"set": {"D": 1}, "expect": {"Q": 0}},
               {"set": {"EN": 1}, "expect": {"Q": 1}}])), c,
           ["The top AND gets D and EN and drives S.", "The bottom AND gets NOT D and EN and drives R.",
            "With EN off both ANDs give 0, so the latch keeps its value."])


def edge_triggered():
    c = C("The D flip-flop")
    d, clk = c.add("switch", 2, 2, "D"), c.add("button", 2, 8, "CLK")
    q = c.add("led", 20, 2, "Q")
    for part, pin in [(d, "out"), (clk, "out"), (q, "in")]:
        c.show(part, pin)
    l = lesson("edge-triggered", "The D flip-flop", "Storing a bit at one moment: the rising clock edge.", 2, c)
    ff = c.add("d_flip_flop", 10, 2)
    c.wire(d, "out", ff, "D")
    c.wire(clk, "out", ff, "CLK")
    c.wire(ff, "Q", q, "in")
    l.task("Clock it", "A latch follows D for as long as it is enabled. A flip-flop stores D only at the moment its "
           "clock goes from 0 to 1, the rising edge, and ignores D at all other times. That makes every part of a "
           "computer change at the same instant.\n\nPlace a D flip-flop, wire D, the button CLK (hold it to keep "
           "it pressed) and Q. Set D, press CLK, then change D without pressing: Q stays.",
           sequence(["D", "CLK"], ["Q"], [
               {"set": {"D": 1}, "expect": {"Q": 0}}, {"pulse": "CLK", "expect": {"Q": 1}},
               {"set": {"D": 0}, "expect": {"Q": 1}}, {"pulse": "CLK", "expect": {"Q": 0}}]), c,
           ["D flip-flop is under Flip-flops; its clock input has a small triangle.",
            "The button is 1 only while held down: one press is one rising edge."])
    l.read("Why edges", "Because flip-flops only change on the clock edge, a circuit can read its own outputs, work "
           "out new values, and store them all at the next edge without the new values running ahead. Counters, "
           "registers and CPUs are built on that.\n\nIn the timing diagram under the canvas, Q only ever changes "
           "a tick after CLK rises, whatever D does in between.")


def register():
    c = C("A register")
    d = c.add("input_pin", 2, 2, "D", width=4, value=5)
    load, clk = c.add("switch", 2, 6, "LOAD"), c.add("button", 2, 10, "CLK")
    q = c.add("probe", 22, 2, "Q", width=4)
    l = lesson("register", "A register", "Four flip-flops side by side store a number.", 2, c)
    r = c.add("register", 12, 2, width=4)
    c.wire(d, "out", r, "D")
    c.wire(load, "out", r, "EN", (9, 7), (9, 4))
    c.wire(clk, "out", r, "CLK", (7, 11), (7, 5))
    c.wire(r, "Q", q, "in")
    l.task("Load a number", "A register is a row of flip-flops with a shared clock: it stores a whole number. Its EN "
           "(enable) input decides whether a clock edge loads D or is ignored.\n\nPlace a Register (under Memory), "
           "wire D, LOAD to EN, CLK and Q. Store a number, then change D with LOAD off and press CLK: Q keeps the "
           "old number.",
           sequence(["D", "LOAD", "CLK"], ["Q"], [
               {"set": {"D": 5, "LOAD": 1}, "pulse": "CLK", "expect": {"Q": 5}},
               {"set": {"D": 9, "LOAD": 0}, "pulse": "CLK", "expect": {"Q": 5}},
               {"set": {"LOAD": 1}, "pulse": "CLK", "expect": {"Q": 9}}]), c,
           ["The register's inputs from the top: D, EN, CLK; RST is at the bottom (leave it free).",
            "A free EN counts as on: wire LOAD to it, or every edge loads."])


def counter_from_flip_flops():
    c = C("Counting with flip-flops")
    clk = c.add("button", 2, 6, "CLK")
    leds = [c.add("led", 15 + 10 * i, 10, f"Q{i}") for i in range(3)]
    l = lesson("counter-from-flip-flops", "Counting with flip-flops", "A ripple counter from three T flip-flops.", 3, c)
    one = c.add("constant", 2, 1, value=1)
    ffs = [c.add("t_flip_flop", 10 + 10 * i, 4) for i in range(3)]
    for i, ff in enumerate(ffs):
        x = 10 + 10 * i
        c.wire(one, "out", ff, "T", (x - 2, 2), (x - 2, 5))
        if i == 0:
            c.wire(clk, "out", ff, "CLK")
        else:
            c.wire(ffs[i - 1], "Qn", ff, "CLK")
        c.wire(ff, "Q", leds[i], "in", (x + 5, 5))
    l.task("A ripple counter", "A T flip-flop toggles (0 to 1 or 1 to 0) at each rising clock edge while T is 1. Each "
           "bit of a binary count toggles when the bit before it goes from 1 to 0, which is when that bit's Qn "
           "rises.\n\nBuild a 3-bit counter from three T flip-flops: T of each from a Constant 1, the first clocked "
           "by CLK, the next ones by the Qn of the one before. Q0 to Q2 show the count.",
           all_of(without("counter"), sequence(["CLK"], ["Q0", "Q1", "Q2"], [
               {"pulse": "CLK", "expect": {"Q0": n & 1, "Q1": n >> 1 & 1, "Q2": n >> 2 & 1}}
               for n in [1, 2, 3, 4, 5, 6, 7, 0, 1]])), c,
           ["A free T input is unknown (X): wire a Constant with Value 1 to all three.",
            "Clock the second flip-flop from the first one's Qn (its lower output).",
            "Q0 is the lowest bit: it toggles at every press."])


def shift_register():
    c = C("A shift register")
    si, clk = c.add("switch", 2, 2, "SI"), c.add("button", 2, 10, "CLK")
    leds = [c.add("led", 16 + 10 * i, 7, f"Q{i}") for i in range(4)]
    l = lesson("shift-register", "A shift register", "Bits marching one place along at every clock edge.", 3, c)
    ffs = [c.add("d_flip_flop", 10 + 10 * i, 2) for i in range(4)]
    for i, ff in enumerate(ffs):
        x = 10 + 10 * i
        c.wire(si if i == 0 else ffs[i - 1], "out" if i == 0 else "Q", ff, "D")
        c.wire(clk, "out", ff, "CLK", (x - 2, 11), (x - 2, 5))
        c.wire(ff, "Q", leds[i], "in", (x + 6, 3))
    l.task("Shift", "Chain four D flip-flops: SI into the first, each Q into the next D, and CLK to all four clocks. "
           "At every press each flip-flop takes the value of the one before it, so the bits move one place right. "
           "Q0 to Q3 show the four flip-flops.",
           all_of(without("register", "counter"), sequence(["SI", "CLK"], ["Q0", "Q1", "Q2", "Q3"], [
               {"set": {"SI": 1}, "pulse": "CLK", "expect": {"Q0": 1, "Q1": 0, "Q2": 0, "Q3": 0}},
               {"set": {"SI": 0}, "pulse": "CLK", "expect": {"Q0": 0, "Q1": 1, "Q2": 0, "Q3": 0}},
               {"set": {"SI": 1}, "pulse": "CLK", "expect": {"Q0": 1, "Q1": 0, "Q2": 1, "Q3": 0}},
               {"pulse": "CLK", "expect": {"Q0": 1, "Q1": 1, "Q2": 0, "Q3": 1}}])), c,
           ["All four flip-flops share the clock: branch the CLK wire.",
            "Q of each flip-flop goes to the D of the next one and to its LED.",
            "Change SI between presses, not while holding CLK."])
    l.read("Parallel load", "Put a multiplexer in front of each D and the register can also load all four bits at "
           "once: see the shift register example under File > Examples.")


# ==================================================================== 6. Clocks and state machines

def clock_divider():
    c = C("Dividing a clock")
    clk, q = c.add("clock", 2, 4, "clock"), c.add("led", 20, 3, "Q")
    l = lesson("clock-divider", "Dividing a clock", "A flip-flop that runs at half the clock's speed.", 2, c)
    l.read("The clock", "A clock part switches between 0 and 1 by itself: its period (8 ticks unless you change it) "
           "is one full cycle. Everything in a computer happens at its edges.")
    one, t = c.add("constant", 2, 0, value=1), c.add("t_flip_flop", 10, 3)
    c.wire(one, "out", t, "T")
    c.wire(clk, "out", t, "CLK")
    c.wire(t, "Q", q, "in")
    l.task("Half the speed", "A T flip-flop with T = 1 toggles at every rising edge, so its output changes half as "
           "often as the clock: a cycle of Q takes two clock cycles. Build it and watch Q blink at half the rate.",
           sequence([], ["Q"], [{"ticks": 6, "expect": {"Q": 1}}, {"ticks": 8, "expect": {"Q": 0}},
                                {"ticks": 8, "expect": {"Q": 1}}]), c,
           ["Use a T flip-flop with a Constant 1 on T.", "The clock goes to its CLK input, Q to the LED."])


def traffic_light():
    c = C("A traffic light")
    clk = c.add("button", 2, 6, "CLK")
    r, y, g = c.add("led", 34, 2, "R", color=RED), c.add("led", 34, 8, "Y", color=YELLOW), \
        c.add("led", 34, 14, "G", color=GREEN)
    l = lesson("traffic-light", "A traffic light", "A state machine: a counter and some gates.", 3, c)
    l.read("States", "A state machine moves through states at each clock edge, and its outputs depend on the state. "
           "A traffic light has four:\n\n| state | Q1 Q0 | R | Y | G |\n|---|---|---|---|---|\n| 0 | 00 | 1 | 0 | 0 |\n"
           "| 1 | 01 | 1 | 1 | 0 |\n| 2 | 10 | 0 | 0 | 1 |\n| 3 | 11 | 0 | 1 | 0 |\n\nA 2-bit counter can hold the "
           "state. Reading the table: R = NOT Q1, Y = Q0, G = Q1 AND NOT Q0.")
    cnt, sp = c.add("counter", 8, 3, width=2), c.add("splitter", 15, 3, width=2)
    c.wire(clk, "out", cnt, "CLK")
    c.wire(cnt, "Q", sp, "in")
    l.task("The state", "Place a Counter (under Memory), set its Bits to 2, wire CLK to it, and split its output into "
           "Q0 and Q1 with a Splitter.", all_of(has("counter"), has("splitter")), c,
           ["The counter's CLK input is the one with the triangle.",
            "Select the counter and set Bits to 2: it counts 0, 1, 2, 3, 0..."])
    nr = c.add("not", 22, 2)
    c.wire(sp, "1", nr, "in", (20, 5), (20, 3))
    c.wire(nr, "out", r, "in")
    c.wire(sp, "0", y, "in", (19, 4), (19, 9))
    expect = [{"R": 1, "Y": 0, "G": 0}, {"R": 1, "Y": 1, "G": 0}, {"R": 0, "Y": 0, "G": 1}, {"R": 0, "Y": 1, "G": 0}]
    l.task("Red and yellow", "R = NOT Q1 and Y = Q0. Wire them up and press CLK to step through the states.",
           sequence(["CLK"], ["R", "Y"], [{"expect": {"R": 1, "Y": 0}}] + [
               {"pulse": "CLK", "expect": {k: v for k, v in expect[n % 4].items() if k != "G"}} for n in range(1, 6)]),
           c, ["Q1 is the splitter's output 1 (the lower one).", "A NOT gate turns Q1 into R."])
    n0, ga = c.add("not", 22, 15), c.add("and", 26, 13)
    c.wire(sp, "0", n0, "in", (18, 4), (18, 16))
    c.wire(sp, "1", ga, "in0", (21, 5), (21, 14))
    c.wire(n0, "out", ga, "in1")
    c.wire(ga, "out", g, "in")
    l.task("Green", "G = Q1 AND NOT Q0: green only in state 2.",
           sequence(["CLK"], ["R", "Y", "G"], [{"expect": expect[0]}] + [
               {"pulse": "CLK", "expect": expect[n % 4]} for n in range(1, 6)]), c,
           ["Branch Q0 into a NOT gate and Q1 into an AND gate.", "The AND gets Q1 and NOT Q0."])


def sequence_detector():
    c = C("A sequence detector")
    x, clk = c.add("switch", 2, 2, "X"), c.add("button", 2, 10, "CLK")
    z = c.add("led", 36, 5, "Z", color=GREEN)
    l = lesson("sequence-detector", "A sequence detector", "Remembering the last two inputs to spot a pattern.", 3, c)
    l.read("Spotting 1, 1", "At every press of CLK the circuit reads X. Z should light up when the last two values "
           "read were both 1.\n\nTwo D flip-flops in a row remember them: the first stores X, the second stores what "
           "the first had. Z is the AND of the two.")
    d1, d2, g = c.add("d_flip_flop", 10, 2), c.add("d_flip_flop", 20, 2), c.add("and", 28, 4)
    c.wire(x, "out", d1, "D")
    c.wire(clk, "out", d1, "CLK", (7, 11), (7, 5))
    c.wire(d1, "Q", d2, "D")
    c.wire(clk, "out", d2, "CLK", (18, 11), (18, 5))
    c.wire(d2, "Q", g, "in0")
    c.wire(d1, "Q", g, "in1", (16, 3), (16, 9), (27, 9), (27, 7))
    c.wire(g, "out", z, "in")
    l.task("Build the detector", "Two D flip-flops (X into the first, its Q into the second, CLK to both) and an AND "
           "gate of both Q outputs for Z.",
           sequence(["X", "CLK"], ["Z"], [
               {"set": {"X": 1}, "pulse": "CLK", "expect": {"Z": 0}}, {"pulse": "CLK", "expect": {"Z": 1}},
               {"set": {"X": 0}, "pulse": "CLK", "expect": {"Z": 0}},
               {"set": {"X": 1}, "pulse": "CLK", "expect": {"Z": 0}}, {"pulse": "CLK", "expect": {"Z": 1}}]), c,
           ["Both flip-flops are clocked by CLK: branch its wire.",
            "The first flip-flop's Q goes to the second's D and to the AND gate.",
            "Z is 1 after two presses with X on."])


# ========================================================================= 7. Memory and computers

def rom():
    c = C("ROM: a table of numbers")
    a = c.add("input_pin", 2, 3, "A", width=3)
    q = c.add("probe", 20, 3, "Q", width=8)
    l = lesson("rom", "ROM: a table of numbers", "Read-only memory: a number stored at every address.", 2, c)
    l.read("Addresses", "A ROM (read-only memory) holds a fixed number at every address. Its input A picks the "
           "address, and its output Q shows the number stored there. With 3 address bits there are 8 addresses, "
           "0 to 7.\n\nComputers keep their programs in ROM-like memory: a list of numbers that the hardware "
           "reads one after another.")
    r = c.add("rom", 10, 3, addressBits=3, width=8, data=[n * n for n in range(8)])
    c.wire(a, "out", r, "A")
    c.wire(r, "Q", q, "in")
    l.task("A table of squares", "Place a ROM (under Memory) between A and Q. In its properties set Address bits to "
           "3 and Bits to 8, and type the contents: the square of every address, 0 1 4 9 16 25 36 49. The "
           "contents are written in hexadecimal, so that is 0 1 4 9 10 19 24 31.",
           table(["A"], ["Q"], lambda n: n * n, {"A": 3}), c,
           ["Select the ROM to see its properties on the right; the contents box takes hex words separated by "
            "spaces, address 0 first.", "16 is 10 in hex (1 sixteen, 0 ones); 25 is 19; 36 is 24; 49 is 31.",
            "Click outside the contents box when you are done: that stores them."])


def ram():
    c = C("RAM: memory you can write")
    addr = c.add("input_pin", 2, 2, "ADDR", width=2)
    data = c.add("input_pin", 2, 6, "DATA", width=4)
    we, clk = c.add("switch", 2, 10, "WE"), c.add("button", 2, 14, "CLK")
    q = c.add("probe", 20, 2, "Q", width=4)
    l = lesson("ram", "RAM: memory you can write", "Storing numbers at addresses and reading them back.", 2, c)
    m = c.add("ram", 12, 2, addressBits=2, width=4)
    c.wire(addr, "out", m, "A")
    c.wire(data, "out", m, "D")
    c.wire(we, "out", m, "WE", (10, 11), (10, 5))
    c.wire(clk, "out", m, "CLK", (7, 15), (7, 6))
    c.wire(m, "Q", q, "in")
    l.task("Write and read", "RAM is memory that can also be written: on a rising clock edge with WE (write "
           "enable) on, the number on D is stored at address A. Q always shows the number at address A.\n\n"
           "Place a RAM (under Memory) with Address bits 2 and Bits 4 and wire it up. Then store 7 at address 1 "
           "and 3 at address 2, turn WE off and read them back.",
           sequence(["ADDR", "DATA", "WE", "CLK"], ["Q"], [
               {"set": {"ADDR": 1, "DATA": 7, "WE": 1}, "pulse": "CLK", "expect": {"Q": 7}},
               {"set": {"ADDR": 2, "DATA": 3}, "pulse": "CLK", "expect": {"Q": 3}},
               {"set": {"ADDR": 1, "WE": 0}, "expect": {"Q": 7}},
               {"set": {"DATA": 9}, "pulse": "CLK", "expect": {"Q": 7}},
               {"set": {"ADDR": 2}, "expect": {"Q": 3}}]), c,
           ["The RAM's inputs from the top: A (address), D (data), WE, CLK.",
            "Writing needs WE on and a CLK press; reading needs neither."])


def shared_buses():
    c = C("Shared buses")
    a = c.add("input_pin", 2, 3, "A", width=4)
    b = c.add("input_pin", 2, 11, "B", width=4)
    ea = c.add("switch", 8, 0, "EA")
    eb = c.add("switch", 8, 8, "EB")
    bus = c.add("probe", 22, 7, "BUS", width=4)
    l = lesson("shared-buses", "Shared buses", "Several parts taking turns on one wire with tri-state buffers.", 3, c)
    l.read("One wire, many sources", "A computer moves numbers between its registers, memory and ALU. Wiring every "
           "part to every other would take a huge number of wires, so they share one: a bus. Only one part may "
           "drive it at a time.\n\nA tri-state buffer (under Gates) passes its input on while EN is 1. While EN is "
           "0 it lets go of the wire: its output is Z, not driven, drawn grey. Several tri-state outputs may share a "
           "wire; ordinary outputs may not.")
    ta = c.add("tri_state", 12, 3, width=4)
    tb = c.add("tri_state", 12, 11, width=4)
    c.wire(a, "out", ta, "in")
    c.wire(ea, "out", ta, "EN", (13, 1))
    c.wire(b, "out", tb, "in")
    c.wire(eb, "out", tb, "EN", (13, 9))
    c.wire(ta, "out", bus, "in", (18, 4), (18, 8))
    c.wire(tb, "out", bus, "in", (18, 12), (18, 8))
    l.task("Two sources on a bus", "Place two tri-state buffers and set Bits to 4. Wire A into one and B into the "
           "other, EA and EB to their EN pins (on top), and both outputs to BUS. EA puts A on the bus, EB puts B "
           "on it.",
           sequence(["A", "B", "EA", "EB"], ["BUS"], [
               {"set": {"A": 5, "B": 9, "EA": 1, "EB": 0}, "expect": {"BUS": 5}},
               {"set": {"EA": 0, "EB": 1}, "expect": {"BUS": 9}},
               {"set": {"B": 12}, "expect": {"BUS": 12}},
               {"set": {"EA": 1, "EB": 0, "A": 3}, "expect": {"BUS": 3}}]), c,
           ["Both outputs go to the same input of BUS: draw the second wire to the same pin.",
            "EN is the pin on top of the buffer."])
    l.read("Conflicts", "Turn EA and EB on together with different numbers on A and B: the bus turns red and BUS "
           "shows X where they disagree. That is a conflict, two outputs fighting over a wire; in a real chip it "
           "can burn out. With both off the bus is Z and BUS shows nothing.")
    pull = c.add("pull_down", 16, 15, width=4)
    c.wire(pull, "out", bus, "in", (20, 16), (20, 8))
    l.task("Nothing on the bus", "A bus nobody drives floats (Z), and a gate reading it reads X. A pull-down (under "
           "Wiring) gives an idle bus a value: 0 while no one drives it, and it gives way as soon as someone does. "
           "Wire a pull-down (Bits 4) to BUS.",
           sequence(["A", "B", "EA", "EB"], ["BUS"], [
               {"set": {"A": 5, "B": 9, "EA": 0, "EB": 0}, "expect": {"BUS": 0}},
               {"set": {"EA": 1}, "expect": {"BUS": 5}},
               {"set": {"EA": 0, "EB": 1}, "expect": {"BUS": 9}},
               {"set": {"EB": 0}, "expect": {"BUS": 0}}]), c,
           ["Its output is on the right: wire it to BUS like the buffers.",
            "Select it and set Bits to 4, the width of the bus."])
    l.read("Memory on a bus", "RAM and ROM have an OE (output enable) pin at the bottom for the same reason: with OE "
           "0 they let go of their output. Left unconnected, OE is 1. The Shared bus example (File > Examples) "
           "has registers, an adder and RAM taking turns on one bus.")


def program_counter():
    c = C("A program counter")
    clk = c.add("button", 2, 6, "CLK")
    r = c.add("rom", 16, 2, "program", addressBits=4, width=4, data=[3, 1, 4, 1, 5, 9, 2, 6])
    out = c.add("hex_display", 26, 0, "OUT")
    c.wire(r, "Q", out, "in")
    l = lesson("program-counter", "A program counter", "A counter stepping through a ROM, like a computer reading "
               "its program.", 2, c)
    pc = c.add("counter", 8, 2, width=4)
    c.wire(pc, "Q", r, "A")
    c.wire(clk, "out", pc, "CLK")
    l.task("Step through the program", "A computer reads its program one word after another: a counter, the "
           "program counter, gives the address of the next word, and goes up by one at every clock edge.\n\n"
           "This ROM holds the digits of pi. Place a Counter (Bits 4), wire CLK to its clock and its Q to the "
           "ROM's address: each press shows the next digit.",
           sequence(["CLK"], ["OUT"], [{"expect": {"OUT": 3}}] +
                    [{"pulse": "CLK", "expect": {"OUT": d}} for d in [1, 4, 1, 5, 9, 2, 6]]), c,
           ["The counter's Q is its output on the right; the ROM's A is its input on the left.",
            "Select the counter and set Bits to 4, the width of the ROM's address."])
    l.read("Jumps", "A jump is just loading the counter with a new address instead of counting: the counter's LD "
           "input does that, with the address on D. Conditional jumps load it only when a flag says so.")


def control_signals():
    c = C("Decoding instructions")
    opc = c.add("input_pin", 2, 6, "OPC", width=2)
    aload = c.add("led", 30, 3, "ALOAD", color=GREEN)
    useadd = c.add("led", 30, 9, "USEADD", color=YELLOW)
    write = c.add("led", 30, 15, "WRITE", color=RED)
    l = lesson("control-signals", "Decoding instructions", "Turning an instruction's number into the signals that "
               "make it happen.", 3, c)
    l.read("Opcodes", "Every instruction has a number, its opcode. In this little machine:\n\n| opcode | "
           "instruction | ALOAD | USEADD | WRITE |\n|---|---|---|---|---|\n| 0 | NOP | 0 | 0 | 0 |\n| 1 | LOAD "
           "| 1 | 0 | 0 |\n| 2 | ADD | 1 | 1 | 0 |\n| 3 | STORE | 0 | 0 | 1 |\n\nALOAD lets the accumulator "
           "take a new value, USEADD makes the ALU add, WRITE writes the memory. A decoder gives one line per "
           "opcode; a signal used by several instructions is the OR of their lines.")
    d, g = c.add("decoder", 10, 4, selectBits=2), c.add("or", 22, 2)
    c.wire(opc, "out", d, "sel")
    c.wire(d, "o1", g, "in0", (17, 6), (17, 3))
    c.wire(d, "o2", g, "in1", (18, 8), (18, 5))
    c.wire(g, "out", aload, "in")
    c.wire(d, "o2", useadd, "in", (18, 8), (18, 10))
    c.wire(d, "o3", write, "in", (16, 9), (16, 16))
    l.task("The control signals", "Build it with a Decoder (Select bits 2) and an OR gate: ALOAD for LOAD and ADD, "
           "USEADD for ADD, WRITE for STORE.",
           table(["OPC"], ["ALOAD", "USEADD", "WRITE"],
                 lambda op: (int(op in (1, 2)), int(op == 2), int(op == 3)), {"OPC": 2}), c,
           ["The decoder's outputs are numbered 0 to 3 from the top.",
            "ALOAD is output 1 OR output 2.", "USEADD is output 2 itself, WRITE output 3."])


def the_cpu():
    cpu = make_cpu.build()
    c = C("The tiny computer")
    c.components, c.wires, c.next_id = cpu.components, cpu.wires, cpu.next_id
    rom_id = next(p["id"] for p in c.components if p["type"] == "rom")
    locked = [p["id"] for p in c.components if p["id"] != rom_id]
    l = lesson("the-cpu", "The tiny computer", "A whole computer from the parts of this course, and a program of "
               "your own.", 3, c, locked=locked)
    l.read("The parts", "This is a complete little computer. At every rising clock edge it does one instruction:\n\n"
           "The program counter (top left) addresses the program ROM. The instruction's top 4 bits (the opcode) "
           "go to the decoder, and a few gates on the right turn its lines into control signals. The other 8 bits "
           "are a number or an address. The ALU computes with the accumulator A and either that number or a byte "
           "from the RAM; OUT shows A on the hex digits.\n\nSignals travel through tunnels named after them, "
           "so follow a name to see where it goes.")
    l.read("Run it", "Press Run if the simulation is paused and watch the hex digits: the program in the ROM shows "
           "the Fibonacci numbers 1, 1, 2, 3, 5 ... 144 and stops. Speed it up with the slider, and click reset "
           "to start it again.\n\nSelect the ROM to read the program: its Assembly tab shows it as text, one "
           "instruction per line (Instructions lists them all), and the Contents tab shows the same program as "
           "the numbers the computer reads.")
    rom_part = next(p for p in c.components if p["id"] == rom_id)
    rom_part["props"]["data"] = [0x100 | 5, 0xE00, 0xA00 | 1, 0xC00 | 5, 0xB00 | 1, 0xF00]
    rom_part["props"]["source"] = COUNTDOWN
    l.task("Your own program", "Change the program so the computer counts down: it should show 5, 4, 3, 2, 1 and "
           "stop. Select the ROM, write the program on its Assembly tab and press Assemble (Ctrl+Z takes it "
           "back). Each line is one instruction: LDI 5 puts 5 in A, OUT shows A, SUBI 1 takes 1 away.",
           watch("OUT", 3000, [0, 5, 4, 3, 2, 1]), c,
           ["Start with LDI 5 and OUT, then take 1 away with SUBI 1.",
            "Stop when A reaches 0: JZ to a HLT; otherwise JMP back to the OUT. Give the lines labels to jump "
            "to: write again: before OUT, and JMP again.",
            "One answer:\n\nLDI 5\nagain: OUT\nSUBI 1\nJZ done\nJMP again\ndone: HLT"])


COUNTDOWN = """; Counts down from 5: shows 5, 4, 3, 2, 1 and stops
        LDI 5
again:  OUT
        SUBI 1
        JZ  done    ; A is 0: stop
        JMP again
done:   HLT
"""

TIMES_SEVEN = """; 6 times 7 by adding 7 six times, showing the total each time.
; RAM[0] counts the additions left; RAM[1] keeps the total while A counts.
        LDI 6
        STA 0       ; additions left = 6
        LDI 0       ; total = 0
loop:   ADDI 7      ; total + 7
        OUT
        STA 1       ; keep the total
        LDA 0
        SUBI 1      ; one addition less
        JZ  done
        STA 0
        LDA 1       ; the total back in A
        JMP loop
done:   HLT
"""


def loops_and_labels():
    cpu = make_cpu.build()
    c = C("Loops and labels")
    c.components, c.wires, c.next_id = cpu.components, cpu.wires, cpu.next_id
    rom_id = next(p["id"] for p in c.components if p["type"] == "rom")
    rom_part = next(p for p in c.components if p["id"] == rom_id)
    rom_part["props"]["data"] = [0x100 | 5, 0xE00, 0xA00 | 1, 0xC00 | 5, 0xB00 | 1, 0xF00]
    rom_part["props"]["source"] = COUNTDOWN
    # The notes describe cpu.json's Fibonacci program: here the ROM holds the countdown
    for p in c.components:
        text = p.get("props", {}).get("text", "")
        if text.startswith("The program in the ROM"):
            p["props"]["text"] = "Select the ROM to read and change its program as assembly"
        elif text.startswith("Fibonacci numbers"):
            p["props"]["text"] = "The program shows its results on these two hex digits"
    locked = [p["id"] for p in c.components if p["id"] != rom_id]
    l = lesson("loops-and-labels", "Loops and labels", "Multiplying on a computer that can only add: a loop, a "
               "counter in memory and labels to jump to.", 3, c, locked=locked)
    l.read("Labels", "Jumps need addresses, and addresses change whenever you add a line. So the assembler lets "
           "you name a line instead: write a name and a colon before it, as in loop: ADDI 7, and jump "
           "to the name, JMP loop. The assembler works out the address. Everything after a ; is a comment, for you "
           "only.\n\nThe ROM holds the countdown from the last lesson: select it and look at its Assembly tab.")
    l.read("Multiplying by adding", "This computer cannot multiply, but 6 × 7 is 7 + 7 + 7 + 7 + 7 + 7: add 7 six "
           "times. The program needs to remember how many additions are left, and A holds only one number, so "
           "the count goes into the RAM: STA 0 stores A at address 0, LDA 0 loads it back.\n\n| step | "
           "instruction |\n|---|---|\n| count = 6 | LDI 6, STA 0 |\n| add 7 to the total | ADDI 7 |\n| one "
           "less to go | LDA 0, SUBI 1, STA 0 |\n| again until the count is 0 | JZ done, JMP loop |")
    rom_part["props"]["data"] = [0x106, 0x300, 0x100, 0x907, 0xE00, 0x301, 0x200, 0xA01, 0xC0C, 0x300,
                                 0x201, 0xB03, 0xF00]
    rom_part["props"]["source"] = TIMES_SEVEN
    l.task("6 times 7", "Write a program that works out 6 × 7 by adding 7 six times, shows the total after every "
           "addition (7, 14, 21 ... 42) and then stops.",
           watch("OUT", 6000, [0, 7, 14, 21, 28, 35, 42]), c,
           ["Keep the total in A while you add and show it, then put it away with STA 1 while A counts; LDA 1 "
            "brings it back.",
            "The loop starts at ADDI 7 (label it loop:) and ends with JMP loop; JZ done jumps out to a HLT when "
            "the count reaches 0.",
            "One answer:\n\nLDI 6\nSTA 0\nLDI 0\nloop: ADDI 7\nOUT\nSTA 1\nLDA 0\nSUBI 1\nJZ done\nSTA 0\n"
            "LDA 1\nJMP loop\ndone: HLT"])


# ===================================================================================== The course

for make in [first_circuit, and_gate, or_not, branches, unknown_and_delay,
             nand_nor, nand_only, xor_from_gates, de_morgan, mux_from_gates,
             binary, splitting, decoder, tunnels,
             half_adder, full_adder, adder_chips, comparator, four_bit_adder, subtraction,
             sr_latch, d_latch, edge_triggered, register, counter_from_flip_flops, shift_register,
             clock_divider, traffic_light, sequence_detector,
             rom, ram, shared_buses, program_counter, control_signals, the_cpu, loops_and_labels]:
    make()

TOPICS = [
    ("signals", "Signals and gates", "Switches and LEDs; AND, OR and NOT; wires, branches and the unknown value X.",
     ["first-circuit", "and-gate", "or-not", "branches", "unknown-and-delay"]),
    ("combining", "Combining gates", "NAND and NOR, building every gate from NAND, XOR, De Morgan's laws and a "
     "multiplexer.", ["nand-nor", "nand-only", "xor-from-gates", "de-morgan", "mux-from-gates"]),
    ("numbers", "Numbers and buses", "Binary numbers, multi-bit wires, splitters, decoders and tunnels.",
     ["binary", "splitting", "decoder", "tunnels"]),
    ("arithmetic", "Arithmetic", "Adders from gates and chips, comparing numbers and subtraction with two's "
     "complement.", ["half-adder", "full-adder", "adder-chips", "comparator", "four-bit-adder", "subtraction"]),
    ("memory", "Memory", "Latches, flip-flops, registers, counters and shift registers.",
     ["sr-latch", "d-latch", "edge-triggered", "register", "counter-from-flip-flops", "shift-register"]),
    ("state", "Clocks and state machines", "Clocks, a traffic light and a sequence detector.",
     ["clock-divider", "traffic-light", "sequence-detector"]),
    ("computers", "Memory and computers", "ROM and RAM, shared buses, a program counter, decoding instructions "
     "and a tiny computer that runs your programs.",
     ["rom", "ram", "shared-buses", "program-counter", "control-signals", "the-cpu", "loops-and-labels"]),
]

if __name__ == "__main__":
    out = Path(__file__).resolve().parents[2] / "lessons"
    save(out, lessons, [{"id": i, "title": t, "description": d, "lessons": l} for i, t, d, l in TOPICS])
    print(f"{len(lessons)} lessons written to {out}")
