"""Helpers for writing LogicSim lessons in Python (see make_lessons.py).

A lesson is a start circuit and steps; each step with a check gets the circuit after it as its
solution. Circuits are built with C, a small builder that mirrors the JSON file format; parts are
placed on the grid by hand, so the wires (straight, Z-shaped or with bends) stay apart.
"""
import copy
import json
from pathlib import Path


class C:
    """A circuit (and the chips it uses) being built up step by step."""

    def __init__(self, name):
        self.name = name
        self.components = []
        self.wires = []
        self.chips = {}
        self.timing = []
        self.next_id = 1

    def add(self, kind, x, y, label="", rotation=0, **props):
        id = self.next_id
        self.next_id += 1
        c = {"id": id, "type": kind, "x": x, "y": y}
        if rotation:
            c["rotation"] = rotation
        if label:
            c["label"] = label
        if kind == "chip":
            c["chip"] = props.pop("chip")
        props = {key: value for key, value in props.items() if value is not None}
        if props:
            c["props"] = props
        self.components.append(c)
        return id

    def wire(self, a, pin_a, b, pin_b, *bends):
        w = {"from": [a, pin_a], "to": [b, pin_b]}
        if bends:
            w["bends"] = [list(p) for p in bends]
        self.wires.append(w)

    def show(self, id, pin, name=""):
        """Adds the signal of a pin to the timing diagram (View > Timing diagram)."""
        signal = {"pin": [id, pin]}
        if name:
            signal["name"] = name
        self.timing.append(signal)

    def use_chip(self, name, chip):
        """Adds a chip (made with chip()) and the chips it uses to the library."""
        self.chips.update(chip["library"])
        self.chips[name] = chip["definition"]

    def doc(self):
        result = {"circuit": {"name": self.name, "components": copy.deepcopy(self.components),
                              "wires": copy.deepcopy(self.wires)}}
        if self.timing:
            result["circuit"]["timing"] = copy.deepcopy(self.timing)
        if self.chips:
            result["chips"] = copy.deepcopy(self.chips)
        return result


def chip(circuit, color="", description=""):
    """A chip from a circuit whose input and output pins are its pins (top to bottom)."""
    definition = {"circuit": {"components": circuit.components, "wires": circuit.wires}}
    if color:
        definition["color"] = color
    if description:
        definition["description"] = description
    return {"definition": definition, "library": dict(circuit.chips)}


# --------------------------------------------------------------------------------------- Checks

def has(kind, count=None, label=None, max=None, chip=None):
    check = {"type": "has", "kind": kind}
    if count is not None:
        check["count"] = count
    if max is not None:
        check["max"] = max
    if label:
        check["label"] = label
    if chip:
        check["chip"] = chip
    return check


def without(*kinds):
    return [has(kind, max=0) for kind in kinds]


def connected(a, b):
    return {"type": "connected", "from": {"label": a}, "to": {"label": b}}


def table(inputs, outputs, function, widths=None):
    """A truth table over every value of the inputs. function(*values) gives the outputs."""
    widths = widths or {}
    sizes = [widths.get(name, 1) for name in inputs]
    total = sum(sizes)
    rows = []
    for combined in range(1 << total):
        values, shift = [], total
        for size in sizes:
            shift -= size
            values.append((combined >> shift) & ((1 << size) - 1))
        result = function(*values)
        if not isinstance(result, tuple):
            result = (result,)
        rows.append(values + list(result))
    return {"type": "truth_table", "inputs": inputs, "outputs": outputs, "rows": rows}


def sequence(inputs, outputs, steps):
    """steps: dicts with set (dict), ticks, pulse (input name) and expect (dict)."""
    return {"type": "sequence", "inputs": inputs, "outputs": outputs, "steps": steps}


def watch(output, ticks, values):
    """Runs the circuit for ticks and compares the values output shows (each change once)."""
    return {"type": "watch", "output": output, "ticks": ticks, "values": values}


def all_of(*checks):
    flat = []
    for check in checks:
        flat.extend(check if isinstance(check, list) else [check])
    return flat[0] if len(flat) == 1 else {"type": "all", "checks": flat}


# -------------------------------------------------------------------------------------- Lessons

class Lesson:
    def __init__(self, id, title, summary, difficulty, start, locked=None):
        self.data = {"format": "logicsim-lesson", "version": 1, "id": id, "title": title,
                     "difficulty": difficulty, "summary": summary, "start": start.doc(),
                     "locked": locked if locked is not None else [c["id"] for c in start.components],
                     "steps": []}

    def read(self, title, text):
        """A step that is only read."""
        self.data["steps"].append({"title": title, "text": text})
        return self

    def task(self, title, text, check, solution, hints):
        """A step to do: check passes on solution (a circuit, C)."""
        self.data["steps"].append({"title": title, "text": text, "hints": hints, "check": check,
                                   "solution": solution.doc()})
        return self


def save(folder, lessons, topics):
    folder = Path(folder)
    ids = set()
    for lesson in lessons:
        ids.add(lesson.data["id"])
        text = json.dumps(lesson.data, indent=1, ensure_ascii=False) + "\n"
        (folder / f"{lesson.data['id']}.json").write_text(text, encoding="utf-8", newline="\n")
    for topic in topics:
        for id in topic["lessons"]:
            assert id in ids, f"topic {topic['id']} lists unknown lesson {id}"
    course = {"format": "logicsim-course", "version": 1, "topics": topics}
    (folder / "course.json").write_text(json.dumps(course, indent=1) + "\n", encoding="utf-8", newline="\n")
