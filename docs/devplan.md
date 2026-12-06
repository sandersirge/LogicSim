# Development plan

What is done and what is left. All eight milestones are done and **v1.2.0 is released**. What is
still open is listed under "Open items"; what could come next under "Ideas for later".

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
| The course | 34 lessons in seven topics, written by `tools/lessons/make_lessons.py` (run it after changing a lesson): signals and gates (5), combining gates (5), numbers and buses (4), arithmetic (6), memory (6), clocks and state machines (3), memory and computers (5: ROM, RAM, a program counter, decoding instructions, programming the tiny computer). `lessons_test` runs every solution through its check and makes sure no start circuit passes already; `editor_test` checks that no lesson circuit has overlapping wires or parts. |

## Open items

- The macOS app has never been started on a real Mac (its contents and signature were checked).
- Renaming a chip while editing its inside and then pressing Undo takes you back out to the main
  circuit (nothing is lost).
- The lesson panel's hints and "Lesson complete" screen, the whole tour, the arithmetic parts and
  the computer were checked by tests and screenshots, not yet clicked through by hand.

## Ideas for later

- A tiny assembler for the computer (text → ROM contents) in the ROM's properties.
- Tri-state buffers and shared buses (a Z value next to 0/1/X).
- Timing diagram view: record chosen wires over time.
- Truth table generator for a selected combinational circuit.
- Wire auto-routing around parts.
