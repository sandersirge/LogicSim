# Development plan

What is done and what is left. All eight milestones are done: **v1.2.0 is released** with the
arithmetic parts, the tiny computer and the complete course. What could come next is under
"Ideas for later".

## Done

| Milestone | What |
|---|---|
| 1. Engine | 0/1/X values on 1–32 bit buses, gates, event-driven simulator with gate delays (latches hold, oscillators oscillate, no zero-width glitches) |
| 2. Circuits | Circuit document, netlist compiler (chips flattened, tunnels, splitters, error messages), JSON files |
| 3. Sequential parts | Flip-flops, latches, register, counter, RAM, ROM, multiplexer, demultiplexer, decoder, priority encoder, all tested |
| 4. Editor (MVP) | Canvas with pan/zoom, placing, wiring (with bends and branches), moving, rotating, undo/redo, copy/paste, live simulation with run/pause/step/speed, properties panel, open/save, examples |
| Fixes and polish | Editing keeps the simulation state (moving/rotating does not recompile; other edits carry stored values, RAM, clock phase and wire values over to the recompiled circuit, matched by component path; Reset powers on); text notes sized to their text; wires of different signals on top of each other highlighted in orange with a warning (examples checked by `editor_test`); `.gitattributes` with LF line endings; pin labels hidden and names/values/notes kept at a readable size when zoomed out; red Exit button in the toolbar |
| Audit fixes | Undo/redo and other commands during a drag end it first (Esc takes it back); saving over an existing file asks; a new wire drawn without bends takes a column free of other signals' wires and pins; junction dots cached instead of recomputed every frame; text notes do not rotate; the simulator no longer applies (and double-counts) an event that was replaced at the same tick when a later one follows, which could end `settle()` early |
| 5. Chips in the editor | New chip from selection (name, colour, description); a Chips section in the toolbox; double-click or Open chip edits its inside with breadcrumbs back, its inputs clickable to try it out; wires to instances follow renamed or moved pins; rename, colour, description and delete (unused chips); a chip cannot contain itself; File > Import / Export chips (name clashes renamed); examples: 4-bit ALU from nested adder chips, gate-level D latch and master-slave flip-flop, ring oscillator, counter on a 7-segment display, multiplexer/decoder, register file, RAM, each checked by `examples_test` (the ALU exhaustively) |
| 6. Release v1.0.0 | Logo drawn in code (`src/gui/logo.cpp`, tested by `logo_test`): window icon and Help > About; `logicsim_icons` / `make icons` writes `res/logicsim.png`, `.ico` (in `logicsim.exe` with version information) and `.icns`; `--version`, `--help`; macOS app bundle option; README with logo, screenshot and downloads; `docs/building.md`; CI (Ubuntu 24.04 and 26.04 with SFML downloaded, as no Ubuntu ships SFML 3.1; Windows MSYS2; macOS Homebrew; engine alone; sanitizers; pinned clang-format; screenshots of every example under Xvfb); Package (static SFML, Windows zip with no DLLs, Linux tar.gz and AppImage, macOS `LogicSim.app`, each with the examples and licence texts); Release on a `v*` tag; toolbox buttons fit both fonts. Downloads tried before tagging: the Windows zip on a PC without MSYS2, the Linux tar.gz and AppImage in clean Ubuntu 24.04 and 26.04 containers; the macOS app was checked but not yet started on a Mac. [v1.0.0](https://github.com/sandersirge/LogicSim/releases/tag/v1.0.0) published with checksums |

## Next: Milestone 7

Built in this order:

1. **Lesson engine (done).** `inc/core/lesson.hpp`: lesson files (start circuit, locked parts,
   steps with text, hints, a check and a solution), checks (`has`, `connected`, `truth_table`,
   `sequence`, `all`) with messages that say what is wrong ("A=1, B=1: Y should be 0 but is 1"),
   `lessons/course.json` with the seven topics. `inc/core/progress.hpp`: steps done, hints used
   and finished lessons per lesson, fractions for the progress bars, saved atomically as
   `progress.json` in the settings folder. Three seed lessons in topic 1 (first circuit, AND,
   OR and NOT). `lessons_test` runs every lesson's solutions through its checks and makes sure
   the start circuit does not pass already.
2. **Learn window (done).** `gui/learn.hpp`: the Learn button in the toolbar, Help > Learn and
   F1 open it; the logo, overall progress bar and a Continue / Start the course button for the next
   unfinished lesson; topics (the one with the next lesson open) with a status mark and progress
   bar, "Coming soon" for empty ones; lessons with a tick in a green circle (or a ring filling up),
   difficulty dots, summary, progress bar and Start / Continue / Review; Reset progress after
   asking. Starting a lesson opens its start circuit as a new document (asking about unsaved
   changes) and names it in the status bar. `lessons/` is copied next to the program and into the
   packages (zip, tar.gz, AppImage, macOS bundle); `--learn` for screenshots, also in CI.
3. **Lesson panel (done).** `gui/lesson_panel.hpp`: at the top of a wider right-hand panel (the
   properties under it): the lesson, steps done, the step's text (paragraphs and tables), Back /
   Check / Next (Finish), what Check found wrong, hints one at a time, then Show me; Start over and
   Course; a "Lesson complete" screen with the hints used and the next lesson. Steps are checked
   quietly after every change, so a finished step is noticed by itself. Hints, Show me and finished
   steps go to the progress file; a lesson continues at its first unfinished step with the circuit
   of the step before. Locked parts work but cannot be moved, turned, changed or deleted; Show me
   and Start over are undoable. `--lesson ID` for screenshots, also in CI; `editor_test` covers it.
4. **App tour (done).** `gui/tour.hpp`: nine steps in a callout beside the part of the window
   they are about, which glows: welcome; place a switch; place an LED; wire them; flip the switch;
   pause with Space; properties; status bar; the Learn button (with "Open the course"). The steps
   that ask for something go on by themselves once it is done (compared with the moment the step
   began); every step can be skipped. It opens on the first start (remembered as `"tour"` in
   `progress.json`, kept by Reset progress) and from Help > Tour of the window; `--tour N` for
   screenshots, also in CI; `editor_test` covers its steps.
5. **Lessons (done for topics 1–6).** 29 lessons, written by `tools/lessons/make_lessons.py`
   (helpers in `common.py`; run it after changing a lesson): signals and gates (5), combining gates
   (5: NAND/NOR, everything from NAND, XOR from gates, De Morgan, a multiplexer), numbers and buses
   (4: binary, splitting, a decoder, tunnels), arithmetic (6: half and full adder, a full adder from
   half adder chips, a comparator, a 4-bit adder from full adder chips, subtraction), memory (6: SR
   and D latch, D flip-flop, register, a ripple counter, a shift register) and clocks and state
   machines (3: a clock divider, a traffic light, a sequence detector). The `has` check takes a
   `max` ("do it without an XOR gate"). `lessons_test` runs every solution through its check;
   `editor_test` checks that no lesson circuit has overlapping wires or parts. Topic 7 comes with
   milestone 8.

## Milestone 7 (v1.1): learning mode

Two parts: a short guided tour of the app, and a course that teaches digital logic from the
ground up in lessons of increasing difficulty.

### App tour

- Opens on the first start (and from Help > Tour): a sequence of tooltips pointing at the toolbox,
  canvas, toolbar, properties and status bar, each with Next / Back / Skip.
- Interactive steps that wait for the user to do the thing ("place a switch", "wire it to the
  LED", "click the switch", "press Space to pause") and move on by themselves.

### Course

- **A Learn window** (Help > Learn, and a button in the toolbar): topics in order, each with its
  lessons, a difficulty mark (1�3 dots) and the state of each lesson. Opening a lesson starts a
  fresh canvas, possibly with parts already placed and locked (given inputs and outputs).
- **Lessons are step by step.** A side panel shows the current step's explanation (text and
  small pictures/diagrams), the goal and a "Check" button. Steps are checked automatically
  where possible:
  - *Action steps* check the document ("an AND gate is placed", "the LED is wired to the gate").
  - *Circuit steps* check behaviour with the engine: the lesson names the input and output pins
    and gives a truth table or a clock-by-clock sequence; the user's circuit is compiled and run
    against it (like the tests do), and a failing row is shown ("A=1, B=0: expected S=1, got 0").
- **Hints:** each step has up to three hints that get more specific (from "think about when the
  output must be 1" to "use an XOR gate"); a "Show me" as the last hint places the solution for
  that step. Using hints is remembered but does not block completion.
- **Progress:**
  - a progress bar per lesson (steps done / steps), per topic and for the whole course;
  - a completed lesson gets a **tick in a green circle** in the lesson list (topics too, once
    all their lessons are done);
  - progress is saved in the user's settings folder (`%APPDATA%/LogicSim/progress.json`,
    `~/.config/LogicSim/` on Linux, `~/Library/Application Support/LogicSim/` on macOS), with
    "Reset progress" in the Learn window.
- **Lesson files** are JSON in `lessons/` (shipped next to the program like `examples/`): topic,
  title, difficulty, starting circuit, and steps (text, check, hints, solution). A `lessons_test`
  runs every lesson's own solution through its checks, so broken lessons fail CI.

### Topics and lessons (easiest first)

1. **Signals and gates:** switches and LEDs; AND, OR, NOT; wires and branches; the X (unknown)
   value; gate delays and watching a signal travel.
2. **Combining gates:** NAND and NOR; building every gate from NAND alone; XOR from basic gates;
   truth tables; De Morgan's laws; a 2-input multiplexer from gates.
3. **Numbers and buses:** binary and hexadecimal; multi-bit wires; splitters and mergers;
   tunnels; decoders, encoders and multiplexers on buses; 7-segment and hex displays.
4. **Arithmetic:** half adder; full adder (as a chip); 4-bit ripple adder; two's complement and
   subtraction; comparing numbers; a 4-bit ALU with flags.
5. **Memory:** feedback and the SR latch; D latch; edge-triggered D flip-flop (master-slave);
   JK and T flip-flops; registers; counters; shift registers (serial and parallel load).
6. **Clocks and state machines:** clocks and timing (setup time, glitches); designing a state
   machine; a traffic-light controller; a sequence detector.
7. **Memory and computers** (with milestone 8): RAM and ROM; a register file; a program counter;
   fetching and decoding instructions; the tiny CPU.

## Milestone 8 (v1.2): a tiny CPU

Done so far: the arithmetic parts (adder, comparator, ALU with eight operations and C/Z/N flags,
`arith_test`), and `examples/cpu.json`, written by `tools/examples/make_cpu.py`: a single-cycle
8-bit accumulator computer (12-bit instructions: 4-bit opcode, 8-bit operand; 16 instructions
NOP LDI LDA STA ADD SUB AND OR XOR ADDI SUBI JMP JZ JC OUT HLT), wired through tunnels, running a
Fibonacci program that `examples_test` checks. Topic 7's lessons (done): ROM (a table of squares
in hex), RAM (write and read back), a program counter stepping through a ROM, decoding opcodes into
control signals, and the tiny computer itself, where the user writes a countdown program into its
ROM. They use a new `watch` check (run the circuit and compare the values an output shows). The
examples and lessons are now copied next to the program at every build. Released as v1.2.0.

- Built-in arithmetic parts: adder, ALU, comparator (faster and smaller than gate-level chips).
- An 8-bit accumulator CPU with about 16 instructions (load, store, add, subtract, logic, jumps,
  conditional jumps, halt) built from registers, a program counter, ROM, RAM and the ALU, as an
  example circuit.
- A demo program in ROM (e.g. counting, or Fibonacci numbers on a display), entered as hex in the
  ROM properties.
- Possibly a tiny assembler (text → ROM contents) in the properties panel.

## Ideas for later

- Tri-state buffers and shared buses (a Z value next to 0/1/X).
- Timing diagram view: record chosen wires over time.
- Truth table generator for a selected combinational circuit.
- Wire auto-routing around parts.
