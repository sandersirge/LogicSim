# <img src="res/logicsim.png" alt="" width="48" align="top"> LogicSim

[![CI](https://github.com/sandersirge/LogicSim/actions/workflows/ci.yml/badge.svg)](https://github.com/sandersirge/LogicSim/actions/workflows/ci.yml)
[![Pages](https://github.com/sandersirge/LogicSim/actions/workflows/pages.yml/badge.svg)](https://github.com/sandersirge/LogicSim/actions/workflows/pages.yml)

**Try it in the browser: [sandersirge.github.io/LogicSim](https://sandersirge.github.io/LogicSim/)**
(nothing to install; the same circuits, examples and lessons as the desktop app, see [web/](web/)).

A logic-gate simulator: place gates on a grid, wire them together and watch the signals
propagate, from single gates to adders, latches, counters and memory.

C++23, SFML 3.1 and Dear ImGui. The simulation engine (`src/core`) has no GUI dependency and is
covered by unit tests. The web version is a TypeScript port in Angular, checked against the
desktop engine with recorded traces.

![LogicSim with the basics example: gates, an SR latch made of NOR gates and a counter on a display](docs/screenshot.png)

## Download

Ready-to-run downloads for Windows (zip), Linux (AppImage or tar.gz) and macOS (zipped app) are on
the [Releases](https://github.com/sandersirge/LogicSim/releases) page; they need nothing else
installed and include the example circuits and the lessons. The Linux tar.gz uses the X libraries every desktop
has (`libxcursor1` and `libxi6` on a minimal system); the AppImage brings its own. On macOS
right-click the app and choose Open the first time (it is not signed with an Apple certificate).

## Features

- Gates: AND, OR, NOT, NAND, NOR, XOR, XNOR, buffer, tri-state buffer (2–8 inputs, 1–32 bit buses)
- Inputs and outputs: switch, button, constant, clock, LED, 7-segment display, hex digit, probe,
  input and output pins
- Wiring: splitter, merger, tunnel (named connection), pull-up, pull-down, text notes
- Plexers: multiplexer, demultiplexer, decoder, priority encoder
- Flip-flops: SR latch, D latch, D / JK / T flip-flops with asynchronous set and reset
- Memory: register, counter, RAM, ROM (with an output enable)
- Arithmetic: adder, comparator, and an ALU (add, subtract, AND, OR, XOR, NOT, shift left, pass B,
  with carry, zero and negative flags)
- Event-driven simulation with gate delays: feedback loops work (latches hold, ring
  oscillators oscillate), every wire is unknown (X, blue) until something drives it
- Run, pause, step one tick or one event, speed from 1 to 100 000 ticks per second
- Edit while it runs: moving, rotating or wiring keeps the stored values (flip-flops, counters,
  RAM, latches made of gates) and the time; Reset powers the circuit on again
- Wires of different signals lying on top of each other (they look connected but are not) are
  shown in orange, with a warning
- Shared buses: tri-state buffers, RAM and ROM can let go of a wire (Z, grey), so several of them
  can take turns on one bus; two driving different values at once is a conflict (red, with a
  warning), and a pull-up or pull-down gives an idle bus a value
- Wires route themselves: a new wire drawn without bends finds its way around parts and off other
  signals' wires, with few bends and as few crossings as it can (it may cross a text note, but
  would rather not); Edit > Tidy wires routes the selected wires again
- Custom chips: select a circuit with its input and output pins and make it a chip; place it from
  the toolbox, open it to change its inside (every instance follows), nest chips in chips, and
  import / export chip libraries
- Undo / redo, copy / paste, rotate, save and open circuits as JSON
- Quick editing: a right-click menu for whatever is under the mouse, arrow keys to move the
  selection, labels and notes edited where they are with a double click
- Finding your way: an overview map in the corner while part of the circuit is out of view, zoom
  buttons, a searchable list of every command, part, label and lesson (Ctrl+K), and the whole
  signal lit up under the mouse
- A dark and a light theme (View > Light theme), and File > Save as image (PNG)
- In the browser also: File > Copy link puts the whole circuit into a link, the app can be
  installed and works without a network, and phones get their buttons within reach of the thumbs

## Chips

Select a circuit together with its Input pin and Output pin parts and click **New chip from
selection** in the toolbox. The pins become the chip's pins, top to bottom, named after their
labels. The chip appears in the toolbox's Chips section; click it to place an instance.

Double-click an instance (or select it and click **Open chip**) to edit its inside: the canvas
gets a blue frame and a breadcrumb bar shows where you are. Its input pins can be clicked to try
it out. Changes apply to every instance; wires to an instance follow its pins when they are
renamed or moved, and the circuit outside goes on from where it was when you return. With nothing
selected the properties panel renames the chip and sets its colour and description. A chip cannot
contain itself. Right-click a chip in the toolbox to open or delete it (only unused chips can be
deleted).

File > Export chips saves every chip of the circuit as a chip library; File > Import chips adds
the chips of a library or circuit file (a chip with a taken name that differs is renamed, and
the chips using it follow).

## Building

Needs CMake 3.28+, a C++23 compiler and SFML 3.1. CMake downloads Dear ImGui, ImGui-SFML and
nlohmann/json, and also SFML if it is not installed.

Windows (MSYS2 UCRT64):

```
pacman -S mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-cmake mingw-w64-ucrt-x86_64-ninja mingw-w64-ucrt-x86_64-sfml
make            # build into build/
make run        # build and start the app
make test       # build and run the tests
```

Linux / WSL / macOS: the same `make` targets (install SFML 3 with your package manager, or let
CMake build it). Without make:

```
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build --output-on-failure
build/bin/logicsim examples/basics.json
```

`-DLOGICSIM_BUILD_GUI=OFF` builds only the engine and its tests (no SFML or ImGui needed).
Every option, CLion, formatting, the icon, CI and releases: [docs/building.md](docs/building.md).

## Using it

| Do this | To |
|---|---|
| Click a part in the toolbox, then click on the grid | place it (hold Shift to place more) |
| Drag from a pin to another pin | wire them (it finds its way around parts); clicks on the grid on the way add your own bends |
| Drag from the middle of a wire | branch it: a new wire from the same output, with a dot where it splits |
| Click a switch, or a bit of an input pin | flip it (hold a button down) |
| Drag a part / drag on empty grid | move it / select an area |
| Double-click a chip | open it to edit its inside (the breadcrumbs lead back) |
| Right or middle drag, mouse wheel | pan, zoom |
| Right click | a menu for the part, wire, pin or empty place under the mouse; while placing or wiring: stop |
| Esc | cancel wiring or placing (during a drag it puts the parts back) |
| Double click a part or note, or F2 | edit its label or text in place (a chip opens) |
| Arrow keys (Shift: 5 steps) | move the selection |
| Ctrl+K, ? | search all commands; every shortcut and gesture |
| R, Del, Ctrl+C / X / V / D, Ctrl+Z / Y | rotate, delete, copy / cut / paste / duplicate, undo / redo |
| Space, `.` | run or pause, step one tick |
| S | search the toolbox (Enter places the first part found) |
| T, P, or the « » tabs | collapse or show the toolbox, the properties |
| Drag the edge of a side panel | resize it (far in: collapse it); double-click: the usual width |
| F | fit the circuit in view |
| Exit (toolbar), Ctrl+Q | quit (asks first when there are unsaved changes) |

Wire colours: bright green 1, dark green 0, blue unknown (X), grey not driven (Z), yellow partly
known, red a conflict on a shared bus. Parts are tinted by their category in the toolbox. What is
under the mouse lights up (a press would act on it); what is selected is cyan, parts with a frame
around them. Hover a pin to see its value in the status bar.

Example circuits are in `examples/` (File > Examples): basics, a gallery of every part, a shift
register, a 4-bit ALU built from nested adder chips, a D latch and a master-slave flip-flop made
of gates, a ring oscillator, a counter on a 7-segment display, a multiplexer and decoder, a
register file, RAM, a shared bus (`bus.json`: an input, two registers, an adder and RAM taking
turns on one bus), and a tiny 8-bit computer (`cpu.json`): a program counter, a program ROM, a
decoder and a few gates for control, RAM, an ALU and an accumulator, running a program that shows
the Fibonacci numbers. `tools/examples/make_cpu.py` writes it and lists its 16 instructions.

**Truth table:** Tools > Truth table (Ctrl+T) lists every combination of the inputs (switches,
buttons and input pins) and what the outputs show, for the whole circuit or the selected parts, in
binary, hex or decimal, up to 16 input bits. It copies as text, Markdown or CSV, and for up to
eight one-bit inputs gives the simplest expression of each one-bit output, such as
`Y = A·B' + A'·B`.

**Timing diagram:** View > Timing diagram draws chosen signals over time under the canvas: one-bit
signals as high and low lines, buses as boxes with their value in hex. Right-click a wire or pin and
choose **Show in timing diagram** (or use the button in a part's properties). Point at it to read
every value at that tick, click twice to measure the ticks between two moments, and copy it all as
CSV. The signals are saved with the circuit.

**Assembler:** select a ROM and its **Assembly** tab takes the tiny computer's programs as text,
one instruction per line, with labels to jump to and `;` comments:

```text
        LDI 5
again:  OUT         ; show A
        SUBI 1
        JZ  done
        JMP again
done:   HLT
```

**Assemble** writes the words into the ROM (one Ctrl+Z takes them back), and an error names its
line ("line 4: unknown label 'don'"). The program is saved with the circuit, and the **Contents**
tab shows every word disassembled ("05: 401  ADD 1").

**First start:** a short tour points at each part of the window and has you place a switch and an
LED, wire them and switch the light on (Help > Tour of the window shows it again).

**Learning mode:** the green **Learn** button (or F1) opens the course: topics from
single gates up to a tiny computer, lessons with a difficulty mark, progress bars and a tick in a
green circle for every finished lesson. Progress is kept in `progress.json` in the settings folder
(`%APPDATA%\LogicSim`, `~/.config/LogicSim` or `~/Library/Application Support/LogicSim`). There are
36 lessons in seven topics, from a single switch to programming a tiny computer in assembly. A lesson opens in a panel on the right: each step explains something and asks you to
build or change part of the circuit; **Check** tests it (and says what is still wrong), up to three
hints get more specific, and **Show me** puts the answer on the canvas (Ctrl+Z takes it back). A step
you finish is noticed by itself; the parts the lesson gives you are locked in place.

`logicsim circuit.json --screenshot out.png --ticks 50` saves a picture after 50 ticks and quits;
`logicsim --help` lists the options. Help > About shows the version.
