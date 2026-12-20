# Development plan

What is done and what is left. All ten milestones are done: **v1.4.0 is released** with the
assembler, the truth table, the timing diagram, wire auto-routing and tri-state buses, and
LogicSim also runs in the browser (milestone 10). Milestones 11, the new look, and 12, quicker
editing, are done since and not released yet. What is still open is listed under "Open items".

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
| 7. Learning mode (v1.1.0) | Lesson engine (`core/lesson.hpp`: lesson files with a start circuit, locked parts and steps with text, hints, a check and a solution; checks `has` (with a `max`), `connected`, `truth_table`, `sequence`, `watch` and `all`, each saying what is wrong); progress (`core/progress.hpp`: steps done, hints, finished lessons, saved atomically as `progress.json` in the settings folder); the Learn window (`gui/learn.hpp`: Learn button, Help > Learn and F1; logo, overall progress and Continue; topics and lessons with difficulty dots, progress bars and a tick in a green circle; Reset progress); the lesson panel (`gui/lesson_panel.hpp`: step text with tables, Back / Check / Next, hints one at a time, Show me, Start over, "Lesson complete"; steps checked quietly after every change; locked parts cannot be moved, changed or deleted); the tour of the window on the first start (`gui/tour.hpp`, nine steps, Help > Tour); `--learn`, `--lesson ID`, `--tour N` for screenshots, also in CI. [v1.1.0](https://github.com/sandersirge/LogicSim/releases/tag/v1.1.0) |
| 8. A tiny CPU (v1.2.0) | Adder, comparator and ALU (eight operations, C/Z/N flags; `arith_test`); `examples/cpu.json` from `tools/examples/make_cpu.py`: a single-cycle 8-bit accumulator computer (12-bit instructions, 16 of them: NOP LDI LDA STA ADD SUB AND OR XOR ADDI SUBI JMP JZ JC OUT HLT) wired through tunnels, running a Fibonacci program that `examples_test` checks; examples and lessons copied next to the program at every build. [v1.2.0](https://github.com/sandersirge/LogicSim/releases/tag/v1.2.0) |
| 9.1 Assembler | `core/assembler.hpp` and its TypeScript port: the tiny computer's 16 instructions (also in `tools/examples/cpu_isa.json`, which `make_cpu.py` reads), labels, `;` comments, decimal/`0x`/`0b` numbers, `.byte`; errors that name the line; a disassembler. The ROM's properties have Contents (hex words and the listing, "05: 401  ADD 1") and Assembly tabs (text, Assemble as one undo step, the errors, an instruction list) in both versions; the source is saved in the ROM (`source`), and `cpu.json`'s program ROM keeps its Fibonacci source. The CPU lesson is done in assembly, and "Loops and labels" multiplies by repeated addition. Tests: `tests/assembler_cases.json` run by `assembler_test` and `assembler.spec.ts` (every instruction, labels, number formats, every error message), the table against `cpu_isa.json`, `cpu.json`'s source giving exactly its words, every saved ROM source matching its words, and every 12-bit word disassembled and assembled back; an app test of the web tabs. `--select LABEL` selects parts for screenshots |
| 9.2 Truth table | `core/truth_table.hpp` and its TypeScript port: every combination of the inputs (switches, buttons, input pins; top to bottom), the circuit settled after each, the outputs (LEDs, output pins, probes, hex digits); of the selected parts if any, and of a chip's inside while it is open; at most 16 input bits (65 536 rows), a warning when the circuit stores values, "~" for rows that do not settle, X for unknown outputs. Quine–McCluskey with an exact cover search gives the simplest sum of products of each one-bit output for up to 8 one-bit inputs (unknown and unsettled rows are don't-cares). Tools > Truth table (Ctrl+T on the desktop; the browser keeps Ctrl+T for itself) in both versions: binary/hex/decimal, rows with a 1 highlighted, copy as text, Markdown or CSV, the expressions, and only the visible rows drawn. The lesson checks keep their own `Runner` (it finds parts by label; the table needs unlabelled ones and the circuit being edited). Tests: `tests/truthtable_cases.json` (from `tools/tests/make_truthtable_cases.py`) run by `truthtable_test` and `truth-table.spec.ts`: gates, majority, a multiplexer, constants, buses, an open output, an oscillator, a flip-flop, the errors, minimiser cases; plus all 256 functions of three variables, a selection, the copy formats and a 65 536-row adder; an app test of the dialog. `--truth-table` for screenshots, also in CI |
| 9.3 Timing diagram | `Simulator::watch(net)` records a watched net's changes as (tick, value) pairs, at most 20 000 per net (the oldest half goes when it is full); `reset()` starts them again and `carryOver()` keeps those of the nets it carries over, so an edit does not lose the diagram. The signals are saved with the circuit (`"timing": [{"pin": [id, "out"], "name": ...}]`) and go with their part. View > Timing diagram in both versions: a panel under the canvas, one-bit signals as high/low lines (X shaded, a one-tick glitch still visible), buses as boxes with hex values; follow, zoom (wheel or buttons), scroll (drag), a cursor with every value at its tick, two marks with the ticks between them, Clear, Copy as CSV (`core/timing.hpp`). A signal is added with a right click on a pin or wire, or Show in timing diagram in a part's properties; rows rename, move and go. The lessons Unknown values and delays, The D latch and The D flip-flop open with their signals in it, and so does the ring oscillator example. Tests: `tests/recorder_cases.json` (from `tools/tests/make_recorder_cases.py`: a buffer chain, a hazard pulse, a clock, a bus, with exact ticks) run by `recorder_test` and `recorder.spec.ts`, plus the history limit, reset, a recompile and the CSV; `json_test` and `editor_test` (adding, undo, recording, saving, deleting) and their web twins; an app test of the panel. `--timing` for screenshots, also in CI |
| 9.4 Wire auto-routing | `core/routing.hpp` and its TypeScript port (`engine/routing.ts`), pure functions: A* on the grid over (point, direction) between two pins, horizontal and vertical steps only, costing 10 a step, 40 a bend, 60 a crossing of another wire and 30 a step on a text note; never through a part's body (outline included) or another signal's pin, never along another signal's wire, no corner on another wire and no other wire's corner on it; it leaves and enters a pin in the direction the pin faces. Ties go to the node furthest along; the search box (the pins' box plus 4, then 12, then 32) grows only while the search reaches its edge and something lies beyond it. The usual L/Z route is kept (and no bends stored) when it keeps the rules and costs no more; equal-cost routes have their middle steps slid towards the middle. A new wire drawn without bends is routed; Edit > Tidy wires re-routes the selected wires (or those between selected parts) in one undo step; with no route in reach the old free-column search is the fallback. Tests: `tests/routing_cases.json` (from `tools/tests/make_routing_cases.py`: around a part, a blocked middle column, feedback, along or across another wire, a pin, a corner, a pin facing down, between rows, through a gap, notes, no way out) run by `routing_test` and `routing.spec.ts` with the same corners in both; the rules on their own; a 40×40 board of parts within a time limit, also when there is no route; `editor_test` and `editor.spec.ts`: a wire around a gate, a free one left automatic, tidying every example leaves no overlaps and one undo takes it back |
| 9.5 Tri-state buffers and shared buses | A fourth value: `Value::undriven` marks the bits that are Z (not driven, drawn grey); whatever reads a wire reads Z as X. `resolve()` gives a shared wire's value bit by bit: Z gives way, equal values agree, an X gives X, different known values give X and a conflict; a pull-up or pull-down fills the bits nobody drives. The compiler lets several outputs share a wire when all of them can let go of it (tri-state buffer, RAM, ROM): each gets a net of its own and the shared net becomes a bus that the simulator resolves at once whenever one of them changes (an ordinary output among them is an error, "Only tri-state outputs ... can share a wire"; a pull-up and a pull-down on one wire too). New parts: tri-state buffer (in, EN on top, out), pull-up and pull-down (a resistor to 1 or 0); RAM and ROM get an OE pin at the bottom, 1 when left unconnected, so old circuits behave as before. Both versions draw a conflict red and say how many shared wires have one; the TypeScript engine is the same (`resolve` in `value.ts`, buses in `compiler.ts` and `simulator.ts`). Example `bus.json`: an input, registers A and B, an adder and RAM, each putting its number on BUS through a tri-state output with its own enable switch, the registers and RAM loading from it, and a pull-down. Lesson "Shared buses" in topic 7: two sources on a bus, conflicts, a pull-down, memory with OE. Tests: `bus_test` and `bus.spec.ts` (every pair of 0/1/X/Z, bit by bit, pulls, four drivers taking turns, a conflict and equal values, an unknown enable, the Z gap and the clash of a hand-over with unequal delays, the errors, RAM and ROM output enables, a recompile keeping the bus value), the example driven through a whole data transfer in `examples_test`, the traces of both engines (with the new example) still equal, and every earlier test unchanged |
| 11. The new look | Side panels that resize by dragging their edge and collapse with a « » tab, T and P, or by dragging far in; widths and state kept in `layout.json` (the browser's storage on the web), a lesson with a width of its own (`core/layout.hpp`, `gui/side_panels.hpp`, `panels/layout.ts`; `layout_test`, `side_panels_test` with a simulated mouse, `layout.spec.ts`, `e2e/panels.e2e.ts`). The toolbox shows a picture of each part, drawn by the canvas code, and has a search field (S). One palette under the same names in `gui/theme.hpp` and `web/src/styles.scss` (`theme.spec.ts` checks that they agree) instead of colours in every file. Panels, sections, buttons and dialogs ease with the same speed; the web version follows "reduce motion". On the canvas a light with rings follows the mouse, the part or wire under it lights up (`hoverTarget` in both editors), the selection is cyan with a frame, names and notes have boxes, and parts have a hue per category (`categoryColor` in `gui/draw.hpp`, `HUES` in `canvas/painter.ts`; `theme.spec.ts` compares the canvas colours too). Fit finds the largest zoom that shows the notes too, as large as they are drawn (`fittedCamera` in both `geometry` files) |
| 12. Quicker editing | From an audit of the interface. **Editing:** a right click (a long press on touch screens) opens a menu for the part, wire, pin or empty place under it, "Paste here" included; the arrow keys move the selection, several in a row as one undo step; a double click or F2 edits a label, tunnel name or note in place; notes have a field of several lines (the web version's joined the lines of a note at the first key). **Finding your way:** an overview map, zoom buttons and the key 0, the command list (Ctrl+K; the search is `core/commands.hpp` and `panels/commands.ts`; the desktop menus are data that both use), Help > Keyboard and mouse (?), and the whole signal lit up under the mouse, tunnels included. **Themes and pictures:** View > Light theme (`theme::setLight`, `setLight` in `painter.ts`; `theme.spec.ts` compares both palettes of both versions) and File > Save as image. **Web only:** File > Copy link (`editor/share.ts`: the packed circuit after the # of the address, which is not sent to the server), installing and working without a network (`public/sw.js`, `manifest.webmanifest`), and on phones one row of icon buttons and a bar at the bottom with Parts, Undo, Redo, Rotate, Delete and Properties (the header went from 216 to 94 pixels). The choices are kept in `settings.json` / the browser's storage. Tests: `settings_test`, `editor_test`, `commands.spec.ts`, `share.spec.ts`, `e2e/editing.e2e.ts`, `e2e/drawers.phone.e2e.ts` |
| The course | 36 lessons in seven topics, written by `tools/lessons/make_lessons.py` (run it after changing a lesson): signals and gates (5), combining gates (5), numbers and buses (4), arithmetic (6), memory (6), clocks and state machines (3), memory and computers (7: ROM, RAM, shared buses, a program counter, decoding instructions, programming the tiny computer, loops and labels). `lessons_test` runs every solution through its check and makes sure no start circuit passes already; `editor_test` checks that no lesson circuit has overlapping wires or parts. |

## Open items

- The macOS app has never been started on a real Mac (its contents and signature were checked).
- The lesson panel's hints and "Lesson complete" screen, the whole tour, the arithmetic parts and
  the computer were checked by tests and screenshots, not yet clicked through by hand.

## Milestone 9 (v1.3 and v1.4): tools for bigger circuits

Five tools, in this order: the small ones that build on what is there first, the engine change
last. v1.3 after the first three, v1.4 after the last two. Each part ends with its tests green, the
README and this plan updated, and CI passing.

### 9.1 An assembler for the tiny computer

Done (see the table above).

### 9.2 A truth table generator

Done (see the table above).

### 9.3 A timing diagram

Done (see the table above).

Released as [v1.3.0](https://github.com/sandersirge/LogicSim/releases/tag/v1.3.0).

### 9.4 Wire auto-routing

Done (see the table above).

### 9.5 Tri-state buffers and shared buses

Done (see the table above). Released as [v1.4.0](https://github.com/sandersirge/LogicSim/releases/tag/v1.4.0).

## Milestone 10: LogicSim on the web (Angular + TypeScript)

The whole app in the browser, with richer animations, published on GitHub Pages
(sandersirge.github.io/LogicSim). It lives in `web/` and uses the same `examples/` and `lessons/`
files as the desktop app; circuit files open in both.

### Order of work

1. **Scaffold (done):** an Angular 22 app (standalone components, signals, SCSS) in `web/`, its own `npm
   test` (Vitest) and `npm run build`, a CI job for it.
2. **Engine in TypeScript (done)** (`web/src/app/engine/`): a port of `src/core` — values with X,
   components and their pins, primitives, netlist, compiler (chips, tunnels, diagnostics),
   simulator (events, delays, settle, carry-over after edits), circuit files, chip commands, lesson
   checks and progress.
3. **The same results as the desktop engine (done):** the engine tests are ported, every example and
   every lesson solution is run in the tests (the CPU's Fibonacci numbers included), and golden
   traces written by the C++ engine (values of every probe and LED over time for each example) are
   compared tick by tick, so the two engines cannot drift apart unnoticed. `tests/trace_test.cpp`
   checks that `web/engine-tests/traces.json` is up to date (`LOGICSIM_WRITE_TRACES=1` rewrites
   it); `npm run test:engine` and `npm run typecheck:engine` in `web/`, and a Web job in CI.
4. **Canvas with animations (done):** the circuit drawn on a canvas, sharp on high-DPI screens,
   every part drawn as in the desktop app (`web/src/app/canvas/`), with
   - signals visibly travelling: when a wire's value changes a pulse runs along it from the
     output, the new colour behind it, taking about one tick (pulses are left out above 400
     ticks/s, where they could not be followed);
   - parts glowing briefly when their output changes, LEDs fading on and off, switch knobs
     sliding;
   - smooth zoom (wheel, + and -, pinch) and pan (drag, flung with inertia), Fit (F);
   - a toolbar (Run/Pause with Space, Step tick with `.`, Step event, Reset, a speed slider from 1
     to 100 000 ticks/s), the examples, clicking switches, holding buttons, flipping the bits of
     input pins, and pin values under the mouse in the status bar.
   Animations follow the system's "reduce motion" setting. The engine runs in the page, with a
   time budget of 10 ms per frame (the toolbar says "at full speed" when the browser cannot keep
   up): measured on the CPU and the gallery at 100 000 ticks/s it needs under 1 ms per frame and
   drawing about 1.5 ms, so a Web Worker is not needed for now.
5. **Editor (done):** `web/src/app/editor/editor.ts` is a port of `gui/editor.cpp` without the GUI
   (tested in Node: `engine-tests/editor.spec.ts`): placing (Shift: more), wiring by dragging or
   clicking with bends, branches dragged from a wire, wires routed around other signals, moving,
   rotating, box and Shift selection, undo/redo, cut/copy/paste/duplicate, property edits (one
   undo step per field), pins kept when settings change, overlapping-wire warnings, locked parts,
   buttons held, input pin bits flipped. The window has the desktop app's menus and shortcuts, the
   toolbox, the properties panel (memory contents live) and the status bar. Animated: parts slide
   into place when moved, placed or undone, new wires grow from their source, the toolbox
   categories fold. Files: Open and Save use the browser's file picker where there is one (saving
   back into the same file), else a download; File > Examples; the work is kept in the browser's
   storage and comes back on the next visit. Touch: drag on empty space pans, two fingers zoom;
   on narrow screens the toolbox and properties slide in over the canvas (instead of a long press
   for context actions, the properties panel has Rotate and Delete).
6. **Chips (done):** New chip from selection opens a dialog (name, colour, description; errors
   shown in it); each chip in the toolbox has a menu (⋯ or right click) to open or delete it
   (delete only when unused); breadcrumbs above the canvas lead back from a chip; the chip panel
   renames it and sets its colour and description; File > Import chips / Export chips.
7. **Learning mode (done):** the Learn window (topics, lessons with difficulty, progress rings
   and bars, Reset progress), the lesson panel (step text with tables, Check, quiet checking on
   every change, hints, Show me, Back / Next / Finish, Lesson complete with the next lesson, Start
   over, Leave), the tour (callouts with a glow, steps that wait for the user, Help > Tour, opens
   by itself on the first visit) and F1. Progress is kept in the browser's storage in the desktop
   app's progress.json format; a lesson on screen continues after a reload. The session logic
   (`src/app/learning/lesson-session.ts`, `tour.ts`) is tested in Node on the real course.
8. **Release (done):** `.github/workflows/pages.yml` tests and builds the app (base href
   `/LogicSim/`) and publishes it to https://sandersirge.github.io/LogicSim/ on every push to main
   that changes `web/`, `examples/` or `lessons/`; the README links to it.

Tests at every step: Vitest for the engine and the app's logic, and Playwright end-to-end tests
in CI for the main flows (done: `web/e2e/`, an example, wiring, storage, chips, a lesson step, the
tour, the phone drawers).

