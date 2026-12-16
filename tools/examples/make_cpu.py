"""Writes examples/cpu.json: a tiny 8-bit computer built from LogicSim's parts.

    python tools/examples/make_cpu.py

Single cycle: at every rising clock edge one instruction is done. The program counter (a counter)
addresses the program ROM; the instruction's opcode goes to a decoder, whose 16 lines are turned
into control signals by a few gates; the ALU computes with the accumulator A and either the
instruction's number or a RAM byte. Signals travel through tunnels (named like the signal), so
every wire is short and straight. examples_test runs the demo program.

Instruction word (12 bits): opcode in bits 8-11, operand (a number n or an address a) in bits 0-7.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lessons"))
from common import C  # noqa: E402

# The instruction set, shared with the assemblers (core/assembler.cpp and the web version's)
_ISA = json.loads((Path(__file__).resolve().parent / "cpu_isa.json").read_text(encoding="utf-8"))
INSTRUCTIONS = [(i["name"], i["what"]) for i in _ISA["instructions"]]
OPCODE = {name: i for i, (name, _) in enumerate(INSTRUCTIONS)}

# Fibonacci numbers: x = 1, y = 1; show x; t = x + y (stop when it does not fit in 8 bits);
# x = y; y = t; again. RAM: x at 0, y at 1, t at 2.
PROGRAM = [
    ("LDI", 1), ("STA", 0), ("STA", 1),
    ("LDA", 0), ("OUT", 0), ("ADD", 1), ("JC", 13), ("STA", 2),
    ("LDA", 1), ("STA", 0), ("LDA", 2), ("STA", 1), ("JMP", 3),
    ("HLT", 0),
]

# The same program as assembly: kept in the ROM, so selecting it shows the program as text
# (assembler_test checks that it assembles to the words above)
PROGRAM_SOURCE = """; Fibonacci numbers: x = 1, y = 1; show x; t = x + y
; (stop when it does not fit in 8 bits); x = y; y = t; again.
; RAM: x at 0, y at 1, t at 2
        LDI 1
        STA 0       ; x = 1
        STA 1       ; y = 1
loop:   LDA 0
        OUT         ; show x
        ADD 1       ; A = x + y
        JC  done    ; too big for 8 bits: stop
        STA 2       ; t = x + y
        LDA 1
        STA 0       ; x = y
        LDA 2
        STA 1       ; y = t
        JMP loop
done:   HLT
"""


def gate_rows(n):
    return [i + 1 + (1 if n % 2 == 0 and i >= n // 2 else 0) for i in range(n)]


def gate_height(n):
    return n + 2 if n % 2 == 0 else n + 1


def pins(kind, props):
    """Pin positions of a part facing east, as builtinSpec has them."""
    if kind == "counter":
        return {"D": (0, 1), "LD": (0, 2), "EN": (0, 3), "CLK": (0, 4), "RST": (2, 5), "Q": (4, 1), "CO": (4, 4)}
    if kind == "rom":
        return {"A": (0, 1), "Q": (4, 1)}
    if kind == "ram":
        return {"A": (0, 1), "D": (0, 2), "WE": (0, 3), "CLK": (0, 4), "Q": (5, 1)}
    if kind == "register":
        return {"D": (0, 1), "EN": (0, 2), "CLK": (0, 3), "RST": (2, 4), "Q": (4, 1)}
    if kind in ("splitter", "merger"):
        result, low = {}, 0
        for i, size in enumerate(props["parts"]):
            name = str(low) if size == 1 else f"{low}-{low + size - 1}"
            result[name] = (2 if kind == "splitter" else 0, i + 1)
            low += size
        result["in" if kind == "splitter" else "out"] = (0 if kind == "splitter" else 2, 1)
        return result
    if kind == "decoder":
        n = 1 << props["selectBits"]
        result = {f"o{i}": (4, row) for i, row in enumerate(gate_rows(n))}
        result["sel"] = (0, gate_height(n) // 2)
        return result
    if kind == "mux":
        n = 1 << props["selectBits"]
        h = gate_height(n)
        result = {f"d{i}": (0, row) for i, row in enumerate(gate_rows(n))}
        result.update({"sel": (2, h), "out": (4, h // 2)})
        return result
    if kind == "alu":
        return {"A": (0, 1), "B": (0, 6), "OP": (2, 7), "Y": (5, 2), "C": (5, 3), "Z": (5, 4), "N": (5, 5)}
    if kind in ("and", "or", "nor"):
        n = props.get("inputs") or 2
        result = {f"in{i}": (0, row) for i, row in enumerate(gate_rows(n))}
        result["out"] = (4, gate_height(n) // 2)
        return result
    if kind == "not":
        return {"in": (0, 1), "out": (2, 1)}
    if kind in ("clock", "button"):
        return {"out": (2, 1)}
    if kind == "probe":
        return {"in": (0, 1)}
    if kind == "hex_display":
        return {"in": (0, 3)}
    raise ValueError(kind)


class Board(C):
    """A circuit that knows where the pins of its parts are, with tunnel helpers."""

    def __init__(self, name):
        super().__init__(name)
        self.at = {}

    def part(self, kind, x, y, label="", **props):
        id = self.add(kind, x, y, label, **props)
        self.at[id] = (kind, x, y, pins(kind, props) if kind not in ("text",) else {})
        return id

    def pin(self, id, name):
        kind, x, y, table = self.at[id]
        px, py = table[name]
        return x + px, y + py

    def tunnel_in(self, signal, width, id, pin, gap=2):
        """A tunnel left of an input pin, pin facing right, `gap` units away."""
        x, y = self.pin(id, pin)
        t = self.add("tunnel", x - gap - 3, y - 1, rotation=2, width=width if width > 1 else None, text=signal)
        self.wire(t, "io", id, pin)

    def tunnel_out(self, signal, width, id, pin, gap=2):
        """A tunnel right of an output pin."""
        x, y = self.pin(id, pin)
        t = self.add("tunnel", x + gap, y - 1, width=width if width > 1 else None, text=signal)
        self.wire(id, pin, t, "io")

    def tunnel_below(self, signal, width, id, pin, gap=2):
        """A tunnel under a pin on the bottom edge, pin facing up."""
        x, y = self.pin(id, pin)
        t = self.add("tunnel", x - 1, y + gap, rotation=1, width=width if width > 1 else None, text=signal)
        self.wire(t, "io", id, pin)

    def inputs(self, id, signals, widths=None):
        """Tunnels into a part's input pins (name -> signal); neighbours 1 apart alternate 2 / 6 away."""
        widths = widths or {}
        for i, (pin, signal) in enumerate(signals):
            self.tunnel_in(signal, widths.get(signal, 1), id, pin, 2 if i % 2 == 0 else 6)


def build():
    b = Board("A tiny computer")
    W8 = {"ARG": 8, "ACC": 8, "RESULT": 8, "OP": 3, "OPC": 4, "OUTLO": 4, "OUTHI": 4}

    # ---- Fetch: clock, reset, program counter, program ROM, the instruction split in two
    clock = b.part("clock", 2, 4, "clock", period=20)
    b.tunnel_out("CLK", 1, clock, "out")
    reset = b.part("button", 2, 9, "reset")
    b.tunnel_out("RST", 1, reset, "out")
    pc = b.part("counter", 20, 4, "program counter", width=8)
    b.inputs(pc, [("D", "ARG"), ("LD", "JUMP"), ("EN", "RUN"), ("CLK", "CLK")], W8)
    b.tunnel_below("RST", 1, pc, "RST")
    words = [OPCODE[name] << 8 | operand for name, operand in PROGRAM]
    rom = b.part("rom", 28, 4, "program", width=12, addressBits=8, data=words, source=PROGRAM_SOURCE)
    b.wire(pc, "Q", rom, "A")
    pcprobe = b.part("probe", 26, 0, "PC", width=8)
    b.wire(pc, "Q", pcprobe, "in")
    split = b.part("splitter", 35, 4, width=12, parts=[8, 4])
    b.wire(rom, "Q", split, "in")
    b.tunnel_out("ARG", 8, split, "0-7")
    b.tunnel_out("OPC", 4, split, "8-11", gap=6)

    # ---- Decode: one line per instruction
    dec = b.part("decoder", 56, 2, "decode", selectBits=4)
    b.tunnel_in("OPC", 4, dec, "sel")
    for i, (name, _) in enumerate(INSTRUCTIONS):
        b.tunnel_out(name, 1, dec, f"o{i}", 2 if i % 2 == 0 else 6)

    # ---- Control signals from the instruction lines
    def gate(kind, x, y, out_signal, signals):
        g = b.part(kind, x, y, inputs=len(signals) if len(signals) > 2 else None)
        b.inputs(g, [(f"in{i}", s) for i, s in enumerate(signals)])
        b.tunnel_out(out_signal, 1, g, "out")
        return g

    gate("or", 84, 2, "IMM", ["LDI", "ADDI", "SUBI"])                            # B from the instruction
    gate("nor", 84, 8, "LOADA", ["NOP", "STA", "JMP", "JZ", "JC", "OUT", "HLT"])  # A gets the ALU's result
    gate("or", 84, 18, "OP0", ["SUB", "SUBI", "OR", "LDI", "LDA"])               # ALU operation, bit 0
    gate("or", 84, 26, "OP1", ["AND", "OR", "LDI", "LDA"])                      # bit 1
    gate("or", 84, 34, "OP2", ["XOR", "LDI", "LDA"])                            # bit 2
    gate("and", 84, 42, "TZ", ["JZ", "ZF"])                                     # jump if zero
    gate("and", 84, 48, "TC", ["JC", "CF"])                                     # jump if carry
    gate("or", 100, 30, "JUMP", ["JMP", "TZ", "TC"])
    run = b.part("not", 100, 38)
    b.tunnel_in("HLT", 1, run, "in")
    b.tunnel_out("RUN", 1, run, "out")
    op = b.part("merger", 104, 18, width=3, parts=[1, 1, 1])
    b.inputs(op, [("0", "OP0"), ("1", "OP1"), ("2", "OP2")])
    b.tunnel_out("OP", 3, op, "out")

    # ---- Data: RAM, the ALU's second operand, the ALU, the accumulator and the flags
    ram = b.part("ram", 20, 24, "data", width=8, addressBits=8)
    b.inputs(ram, [("A", "ARG"), ("D", "ACC"), ("WE", "STA"), ("CLK", "CLK")], W8)
    mux = b.part("mux", 30, 24, selectBits=1, width=8)
    b.wire(ram, "Q", mux, "d0")
    b.tunnel_in("ARG", 8, mux, "d1")
    b.tunnel_below("IMM", 1, mux, "sel")
    alu = b.part("alu", 38, 20, width=8)
    b.wire(mux, "out", alu, "B")
    b.tunnel_in("ACC", 8, alu, "A")
    b.tunnel_below("OP", 3, alu, "OP")
    b.tunnel_out("RESULT", 8, alu, "Y")
    b.tunnel_out("CNEW", 1, alu, "C", gap=6)
    b.tunnel_out("ZNEW", 1, alu, "Z")

    def register(x, y, label, width, d, enable, q):
        r = b.part("register", x, y, label, width=width)
        b.inputs(r, [("D", d), ("EN", enable), ("CLK", "CLK")], W8)
        b.tunnel_below("RST", 1, r, "RST")
        if q:
            b.tunnel_out(q, width, r, "Q")
        return r

    register(66, 20, "accumulator", 8, "RESULT", "LOADA", "ACC")
    register(66, 30, "Z flag", 1, "ZNEW", "LOADA", "ZF")
    register(66, 40, "C flag", 1, "CNEW", "LOADA", "CF")

    # ---- Output: a register the program writes with OUT, shown as two hex digits and in decimal
    out = register(20, 40, "out register", 8, "ACC", "OUT", None)
    outprobe = b.part("probe", 26, 36, "OUT", width=8)
    b.wire(out, "Q", outprobe, "in")
    digits = b.part("splitter", 28, 40, width=8, parts=[4, 4])
    b.wire(out, "Q", digits, "in")
    b.tunnel_out("OUTLO", 4, digits, "0-3")
    b.tunnel_out("OUTHI", 4, digits, "4-7", gap=6)
    high = b.part("hex_display", 34, 50, color="#30e060")
    b.tunnel_in("OUTHI", 4, high, "in")
    low = b.part("hex_display", 46, 50, color="#30e060")
    b.tunnel_in("OUTLO", 4, low, "in")
    acc = b.part("probe", 56, 50, "A", width=8)
    b.tunnel_in("ACC", 8, acc, "in")

    # ---- Notes
    b.add("text", 30, -6, text="A tiny computer: one instruction per clock tick (click reset to start again)")
    table = "\n".join(f"{i:X}  {name:<5} {what}" for i, (name, what) in enumerate(INSTRUCTIONS))
    b.add("text", 120, 2, text="Instructions (opcode, name, what it does):\n" + table)
    listing = "\n".join(f"{i:2}: {name} {operand if name not in ('OUT', 'HLT') else ''}".rstrip() +
                        f"   = {OPCODE[name] << 8 | operand:03X}" for i, (name, operand) in enumerate(PROGRAM))
    b.add("text", 120, 42, text="The program in the ROM (address: instruction = hex word);\n"
                                "select the ROM to read and change it as assembly:\n" + listing)
    b.add("text", 30, 60, text="Fibonacci numbers: 1, 1, 2, 3, 5 ... up to 144, then it stops")
    return b


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    doc = {"format": "logicsim", "version": 1, **build().doc()}
    path = root / "examples" / "cpu.json"
    path.write_text(json.dumps(doc, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {path}")
