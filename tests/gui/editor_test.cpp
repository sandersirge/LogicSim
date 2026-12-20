// The editor driven like a user would: place parts, wire them, flip a switch, move, undo/redo,
// delete, rotate, copy and paste. No window is opened.
#include "check.hpp"
#include "gui/editor.hpp"
#include "gui/learn.hpp"
#include "gui/lesson_panel.hpp"
#include "gui/tour.hpp"

#include <array>
#include <cmath>
#include <filesystem>
#include <format>

using namespace logic;
using test::check;

namespace {

using Button = sf::Mouse::Button;

// The editor starts with grid point (0, 0) at screen (40, 40) and 20 pixels per grid unit
ImVec2 screen(float x, float y) {
	return {40.f + x * gui::GRID, 40.f + y * gui::GRID};
}

void click(gui::Editor& e, float x, float y, bool shift = false) {
	e.mouseMoved(screen(x, y));
	e.mousePressed(Button::Left, screen(x, y), shift);
	e.mouseReleased(Button::Left, screen(x, y));
}

void drag(gui::Editor& e, float x1, float y1, float x2, float y2) {
	e.mouseMoved(screen(x1, y1));
	e.mousePressed(Button::Left, screen(x1, y1), false);
	e.mouseMoved(screen((x1 + x2) / 2, (y1 + y2) / 2));
	e.mouseMoved(screen(x2, y2));
	e.mouseReleased(Button::Left, screen(x2, y2));
}

sf::Event::KeyPressed key(sf::Keyboard::Key code, bool control = false) {
	sf::Event::KeyPressed k{};
	k.code = code;
	k.control = control;
	return k;
}

const Component* find(const gui::Editor& e, Kind kind) {
	for (const Component& c : e.document().main.components) {
		if (c.kind == kind) {
			return &c;
		}
	}
	return nullptr;
}

void fitTest() {
	// A circuit 100 x 40 with a note of a fixed size in pixels centred on its right edge
	const gui::Bounds layout{0.f, 0.f, 100.f, 40.f};
	auto fit = [&](float pixels) {
		return gui::fittedCamera({50.f, 0.f}, {1080.f, 2000.f}, layout, [&](float scale) {
			gui::Bounds b = layout;
			b.add({100.f, 0.f}, {100.f + pixels / 2 / scale, 0.f});
			return b;
		});
	};
	auto x = [](const gui::Camera& c, float world) { return c.toScreen(ImVec2{world, 0.f}).x; };
	gui::Camera plain = fit(0.f), small = fit(200.f), huge = fit(3000.f);
	check(std::abs(plain.scale() - 10.f) < 0.01f && std::abs(x(plain, 50.f) - 565.f) < 0.1f,
	      "Fit fills the view with the circuit");
	check(x(small, 0.f) >= 50.f && x(small, 100.f) + 100.f <= 1080.f && small.scale() > 8.9f,
	      "Fit makes room for a note that stays large");
	check(std::abs(huge.scale() - 10.f) < 0.01f, "Fit shows the circuit when a note cannot fit");
}

void nudgeAndMenuTest() {
	gui::Editor e;
	e.setRunning(false);
	e.startPlacing(Kind::Switch);
	click(e, 1, 1);
	e.startPlacing(Kind::Led);
	click(e, 7, 1);
	const int sw = find(e, Kind::Switch)->id, led = find(e, Kind::Led)->id;
	const Point start = e.circuit().find(sw)->pos, ledStart = e.circuit().find(led)->pos;
	click(e, 1, 1);
	e.keyPressed(key(sf::Keyboard::Key::Right));
	e.keyPressed(key(sf::Keyboard::Key::Down));
	check(e.circuit().find(sw)->pos == Point{start.x + 1, start.y + 1}, "arrow keys move the selection");
	click(e, 7, 1);
	e.nudge(5, 0);
	e.undo();
	check(e.circuit().find(led)->pos == ledStart && e.circuit().find(sw)->pos.x == start.x + 1,
	      "nudging another part is another undo step");
	e.undo();
	check(e.circuit().find(sw)->pos == start, "nudges in a row are one undo step");

	e.cancel();
	e.rightClicked(screen(1, 1));
	std::optional<gui::Editor::Context> context = e.takeContext();
	check(context && context->target == gui::Editor::ContextTarget::Part && e.selection().contains(sw),
	      "a right click selects the part under it");
	check(!e.takeContext(), "the menu opens once");
	e.selectAll();
	e.copySelection();
	e.paste(ImVec2{20.2f, 9.9f});
	bool placed = false;
	for (int id : e.selection()) {
		placed = placed || e.circuit().find(id)->pos == Point{20, 10};
	}
	check(placed && e.selection().size() == 2, "paste here puts the corner under the mouse");

	// The map in the corner, and what it takes to see the whole circuit again
	const gui::Camera map = gui::minimapCamera({0.f, 0.f}, {180.f, 120.f}, {-10.f, 5.f, 90.f, 45.f});
	check(std::abs(map.toScreen(ImVec2{-10.f, 5.f}).x - 8.f) < 0.01f &&
	          std::abs(map.toScreen(ImVec2{40.f, 25.f}).y - 60.f) < 0.01f,
	      "the overview shows the whole circuit, centred");
	e.setCanvas({0.f, 0.f}, {800.f, 600.f});
	e.fitView();
	check(!e.partsOutOfView(), "no overview while everything is in view");
	e.goTo(sw);
	e.zoomBy(8.f);
	check(e.partsOutOfView() && e.selection() == std::set<int>{sw}, "zoomed in on a part");

	e.setText(sw, "A");
	check(e.textOf(sw) == "A" && e.circuit().find(sw)->label == "A", "the label is edited in place");
	e.undo();
	check(e.textOf(sw).empty(), "editing a label is one undo step");
	e.setLocked({sw});
	check(!e.canEditText(sw), "a lesson's part keeps its label");
}

} // namespace

int main() {
	fitTest();
	nudgeAndMenuTest();
	gui::Editor e;
	e.setRunning(false);

	// Place a switch, a NOT gate and an LED (each placed centred on the click)
	e.startPlacing(Kind::Switch);
	click(e, 3, 3);
	e.startPlacing(Kind::Not);
	click(e, 9, 3);
	e.startPlacing(Kind::Led);
	click(e, 14, 3);
	check(e.document().main.components.size() == 3, "three parts placed");
	check(!e.placing(), "placing ends after one click");
	const Component* sw = find(e, Kind::Switch);

	// What the mouse over the canvas lights up: the part, but not while it is over a panel or placing
	e.mouseMoved(screen(3.2f, 2.6f));
	check(!e.hoverTarget(), "nothing lights up while the mouse is over a panel");
	e.setMouseOver(true);
	check(e.hoverTarget() == gui::Editor::HoverTarget{false, sw->id}, "the part under the mouse lights up");
	e.startPlacing(Kind::And);
	check(!e.hoverTarget(), "nothing lights up while placing");
	e.cancel();
	e.mouseMoved(screen(30, 30));
	check(!e.hoverTarget(), "nothing lights up on empty grid");
	const Component* inv = find(e, Kind::Not);
	const Component* led = find(e, Kind::Led);
	check(sw && sw->pos == Point{2, 2} && inv && inv->pos == Point{8, 2} && led && led->pos == Point{13, 2},
	      "positions snapped to the grid");
	int swId = sw->id, notId = inv->id, ledId = led->id;

	// Wire switch -> NOT by dragging pin to pin, and LED -> NOT backwards (gets turned around)
	drag(e, 4, 3, 8, 3);
	drag(e, 13, 3, 10, 3);
	const auto& wires = e.document().main.wires;
	check(wires.size() == 2, std::format("two wires ({})", wires.size()));
	check(wires.size() == 2 && wires[1].from.component == notId && wires[1].to.component == ledId,
	      "a wire drawn from an input to an output is stored output -> input");
	check(e.pinValue(ledId, 0) == Value::of(1, 1), "NOT 0 lights the LED");
	e.mouseMoved(screen(6, 3.1f));
	check(e.hoverTarget() == gui::Editor::HoverTarget{true, 0}, "the wire under the mouse lights up");
	e.mouseMoved(screen(4, 3));
	check(!e.hoverTarget(), "a pin has its ring instead");

	// Flip the switch by clicking its body, then run a few ticks
	click(e, 2.6f, 2.5f);
	check(e.document().main.find(swId)->props.value == 1, "click flips the switch");
	e.runTicks(5);
	check(e.pinValue(ledId, 0) == Value::of(0, 1), "LED goes off after the NOT delay");

	// Move the NOT gate down by 4 and undo / redo it
	drag(e, 9, 2.3f, 9, 6.3f);
	check(e.document().main.find(notId)->pos == Point{8, 6}, "drag moves the gate");
	check(e.document().main.wires.size() == 2, "wires stay attached");
	e.undo();
	check(e.document().main.find(notId)->pos == Point{8, 2}, "undo moves it back");
	e.redo();
	check(e.document().main.find(notId)->pos == Point{8, 6}, "redo moves it again");

	// Delete the selected NOT gate: its wires go too; undo brings everything back
	check(e.selection().contains(notId), "the moved gate is selected");
	e.keyPressed(key(sf::Keyboard::Key::Delete));
	check(e.document().main.find(notId) == nullptr && e.document().main.wires.empty(),
	      "delete removes gate and wires");
	e.keyPressed(key(sf::Keyboard::Key::Z, true));
	check(e.document().main.find(notId) != nullptr && e.document().main.wires.size() == 2,
	      "Ctrl+Z restores them");

	// Rotate the LED
	click(e, 14.2f, 2.4f);
	check(e.selection().size() == 1 && e.selection().contains(ledId), "click selects the LED");
	e.keyPressed(key(sf::Keyboard::Key::R));
	check(e.document().main.find(ledId)->rotation == 1, "R rotates");

	// Select everything with a rubber band, copy and paste
	drag(e, 0.5f, 0.5f, 20, 12);
	check(e.selection().size() == 3, std::format("rubber band selects all three ({})", e.selection().size()));
	e.keyPressed(key(sf::Keyboard::Key::C, true));
	e.keyPressed(key(sf::Keyboard::Key::V, true));
	check(e.document().main.components.size() == 6 && e.document().main.wires.size() == 4,
	      "paste copies the parts and the wires between them");
	check(e.compiled().diagnostics.empty(), "the pasted copy compiles cleanly");

	// Wire with a bend: start at a pin, click on the grid, finish on a pin
	size_t before = e.document().main.wires.size();
	e.startPlacing(Kind::Led);
	click(e, 14, 13);
	click(e, 4, 3);   // switch output: start
	click(e, 6, 13);  // bend
	click(e, 13, 13); // LED input: finish
	check(e.document().main.wires.size() == before + 1 && !e.document().main.wires.back().bends.empty(),
	      "click-click-click wiring with a bend");

	// Branch: drag from the middle of a wire to another pin
	gui::Editor f;
	f.setRunning(false);
	f.startPlacing(Kind::Switch);
	click(f, 3, 3); // switch at (2, 2), output (4, 3)
	f.startPlacing(Kind::Led);
	click(f, 14, 3); // LED at (13, 2), input (13, 3)
	f.startPlacing(Kind::Led);
	click(f, 14, 9); // LED at (13, 8), input (13, 9)
	drag(f, 4, 3, 13, 3);
	drag(f, 8.2f, 3.1f, 13, 9);
	const auto& fw = f.document().main.wires;
	check(fw.size() == 2, std::format("branch added a second wire ({})", fw.size()));
	if (fw.size() == 2) {
		check(fw[1].from == fw[0].from, "the branch starts at the same output");
		check(fw[1].bends.size() == 1 && fw[1].bends[0] == Point{8, 3},
		      "and follows the wire to the grab point");
		int swId = fw[0].from.component;
		click(f, 2.6f, 2.5f);
		f.runTicks(3);
		check(f.pinValue(fw[0].to.component, 0) == Value::of(1, 1) &&
		          f.pinValue(fw[1].to.component, 0) == Value::of(1, 1),
		      "both LEDs follow the switch");
		check(f.document().main.find(swId)->props.value == 1, "switch is on");
	}
	// A click (no drag) on a wire only selects it
	click(f, 6.f, 3.f);
	check(f.document().main.wires.size() == 2 && f.selection().empty(), "click on a wire selects it");
	check(f.overlaps().empty(), "a branch running along its own wire is not an overlap");

	// Wires of different signals on the same grid line are found (they look connected)
	gui::Editor h;
	h.setRunning(false);
	h.startPlacing(Kind::Switch);
	click(h, 3, 3); // output (4, 3)
	h.startPlacing(Kind::Led);
	click(h, 14, 3); // LED at (13, 2), input (13, 3)
	h.startPlacing(Kind::Switch);
	click(h, 3, 7); // output (4, 7)
	h.startPlacing(Kind::Led);
	click(h, 14, 7); // input (13, 7)
	drag(h, 4, 3, 13, 3);
	click(h, 4, 7);
	click(h, 6, 3); // bends that run along the first wire from x = 6 to 10
	click(h, 10, 3);
	click(h, 10, 7);
	click(h, 13, 7);
	check(h.document().main.wires.size() == 2, "two wires");
	auto same = [](const gui::Segment& s, Point a, Point b) {
		return (s.a == a && s.b == b) || (s.a == b && s.b == a);
	};
	check(h.overlaps().size() == 1 && same(h.overlaps()[0], {6, 3}, {10, 3}),
	      std::format("the overlap from (6, 3) to (10, 3) is found ({})", h.overlaps().size()));
	drag(h, 14.2f, 2.4f, 14.2f, 3.4f); // the first LED one row down: its wire now turns at x = 8
	check(h.overlaps().size() == 1 && same(h.overlaps()[0], {6, 3}, {8, 3}),
	      "moving a part updates the overlaps");
	h.undo();
	check(h.overlaps().size() == 1 && same(h.overlaps()[0], {6, 3}, {10, 3}), "and so does undo");

	// Editing keeps the simulation going: a counter keeps its count when it is moved, rotated or
	// wired up, and only Reset (power on) clears it
	gui::Editor g;
	g.setRunning(false);
	g.startPlacing(Kind::Clock);
	click(g, 3, 3); // clock at (2, 2), output (4, 3)
	g.startPlacing(Kind::Counter);
	click(g, 10, 5.5f); // counter at (8, 3), CLK (8, 7), Q (12, 4)
	const Component* counter = find(g, Kind::Counter);
	check(counter && counter->pos == Point{8, 3}, "counter placed");
	int counterId = counter ? counter->id : -1;
	const int Q = 5;
	drag(g, 4, 3, 8, 7);
	g.runTicks(40); // rising clock edges at 4, 12, 20, 28 and 36
	check(g.pinValue(counterId, Q) == Value::of(5, 4),
	      std::format("counter counted to 5 ({})", g.pinValue(counterId, Q).binary()));
	logic::Tick time = g.time();
	drag(g, 10, 5, 10, 9);
	check(g.document().main.find(counterId)->pos == Point{8, 7}, "counter moved");
	check(g.pinValue(counterId, Q) == Value::of(5, 4) && g.time() == time,
	      "moving keeps the count and the time");
	g.keyPressed(key(sf::Keyboard::Key::R));
	g.keyPressed(key(sf::Keyboard::Key::R));
	g.keyPressed(key(sf::Keyboard::Key::R));
	g.keyPressed(key(sf::Keyboard::Key::R));
	check(g.pinValue(counterId, Q) == Value::of(5, 4), "rotating keeps the count");
	g.startPlacing(Kind::Probe);
	click(g, 20, 8); // probe at (18, 7), input (18, 8)
	drag(g, 12, 8, 18, 8);
	check(g.document().main.wires.size() == 2, "probe wired to Q");
	check(g.pinValue(counterId, Q) == Value::of(5, 4), "adding parts and wires keeps the count");
	g.runTicks(8);
	check(g.pinValue(counterId, Q) == Value::of(6, 4), "and counting goes on");
	g.undo();
	check(g.pinValue(counterId, Q) == Value::of(6, 4), "undo keeps the count too");
	g.resetSimulation();
	g.runTicks(1);
	check(g.pinValue(counterId, Q) == Value::of(0, 4), "Reset powers on again: count 0");

	// Ctrl+Z in the middle of a drag takes the drag back (and Ctrl+Y does it again); Esc cancels it
	gui::Editor k;
	k.setRunning(false);
	k.startPlacing(Kind::And);
	click(k, 4, 4); // AND at (2, 2), 4 x 4
	int andId = k.document().main.components.front().id;
	auto halfDrag = [&](float x1, float y1, float x2, float y2) {
		k.mouseMoved(screen(x1, y1));
		k.mousePressed(Button::Left, screen(x1, y1), false);
		k.mouseMoved(screen(x2, y2));
	};
	halfDrag(4, 4, 10, 4);
	check(k.document().main.find(andId)->pos == Point{8, 2}, "the gate follows the mouse");
	k.keyPressed(key(sf::Keyboard::Key::Z, true));
	k.mouseMoved(screen(12, 4));
	k.mouseReleased(Button::Left, screen(12, 4));
	check(k.document().main.find(andId)->pos == Point{2, 2}, "Ctrl+Z during a drag takes it back");
	check(k.canRedo(), "and it can be redone");
	k.redo();
	check(k.document().main.find(andId)->pos == Point{8, 2}, "Ctrl+Y moves it again");
	halfDrag(10, 4, 10, 8);
	k.keyPressed(key(sf::Keyboard::Key::Escape));
	k.mouseReleased(Button::Left, screen(10, 8));
	check(k.document().main.find(andId)->pos == Point{8, 2}, "Esc during a drag cancels it");
	k.undo();
	check(k.document().main.find(andId)->pos == Point{2, 2}, "and leaves no undo step behind");

	// Text notes do not turn
	k.startPlacing(Kind::Text);
	k.rotateSelection();
	click(k, 20, 20);
	k.keyPressed(key(sf::Keyboard::Key::R));
	check(find(k, Kind::Text) && find(k, Kind::Text)->rotation == 0, "R leaves text notes alone");

	// A new wire whose usual route would run along another signal's wire takes another column
	gui::Editor r;
	r.setRunning(false);
	r.startPlacing(Kind::Switch);
	click(r, 3, 3); // output (4, 3)
	r.startPlacing(Kind::Switch);
	click(r, 3, 5); // output (4, 5)
	r.startPlacing(Kind::Led);
	click(r, 13, 9); // input (12, 9)
	r.startPlacing(Kind::Led);
	click(r, 13, 11);      // input (12, 11)
	drag(r, 4, 3, 12, 9);  // turns at x = 8
	drag(r, 4, 5, 12, 11); // would also turn at x = 8
	const auto& rw = r.document().main.wires;
	check(rw.size() == 2 && rw[0].bends.empty(), "a free route stays automatic");
	check(rw.size() == 2 && rw[1].bends.size() == 2 && rw[1].bends[0].x != 8,
	      "the second wire turns in another column");
	check(r.overlaps().empty(), "so the wires do not overlap");

	// Chips: make one from a selection, place it, open it, change it, go back
	gui::Editor c;
	c.setRunning(false);
	c.startPlacing(Kind::InputPin);
	click(c, 3, 3); // A at (2, 2), output (4, 3)
	c.startPlacing(Kind::InputPin);
	click(c, 3, 7); // B at (2, 6), output (4, 7)
	c.startPlacing(Kind::Xor);
	click(c, 10, 4); // XOR at (8, 2): in0 (8, 3), in1 (8, 5), out (12, 4)
	c.startPlacing(Kind::OutputPin);
	click(c, 17, 4); // input (16, 4)
	drag(c, 4, 3, 8, 3);
	drag(c, 4, 7, 8, 5);
	drag(c, 12, 4, 16, 4);
	c.keyPressed(key(sf::Keyboard::Key::A, true));
	check(c.createChip("Odd", "#336699", "1 when A and B differ").empty(), "chip made from the selection");
	check(!c.createChip("Odd", "", "").empty(), "a second chip with the same name is refused");
	c.cancel();
	check(!c.createChip("Other", "", "").empty(), "a chip needs its pins in the selection");
	check(c.document().library.find("Odd") && c.document().main.components.size() == 4,
	      "the chip is in the library and the circuit stays");

	c.startPlacingChip("Odd");
	click(c, 21.5f, 11.5f); // 3 x 3 at (20, 10): in0 (20, 11), in1 (20, 12), out0 (23, 11)
	const Component* odd = find(c, Kind::Chip);
	check(odd && odd->pos == Point{20, 10}, "chip instance placed");
	int oddId = odd ? odd->id : -1;
	c.startPlacing(Kind::Switch);
	click(c, 15, 10); // output (16, 10)
	int s1 = c.document().main.components.back().id;
	c.startPlacing(Kind::Switch);
	click(c, 15, 14); // output (16, 14)
	c.startPlacing(Kind::Led);
	click(c, 27, 11); // input (26, 11)
	int ledOut = c.document().main.components.back().id;
	drag(c, 16, 10, 20, 11);
	drag(c, 16, 14, 20, 12);
	drag(c, 23, 11, 26, 11);
	check(c.document().main.wires.size() == 6, "instance wired");
	click(c, 14.6f, 9.5f); // switch 1 on
	c.runTicks(10);
	check(c.pinValue(ledOut, 0) == Value::of(1, 1), "1 xor 0 lights the LED");

	c.doubleClicked(screen(21.5f, 11.5f));
	check(c.editPath().size() == 1 && c.editPath()[0] == "Odd" && c.circuit().components.size() == 4,
	      "a double click opens the chip");
	check(!c.canPlace("Odd"), "a chip cannot be placed inside itself");
	c.startPlacingChip("Odd");
	check(!c.placing(), "so it is not placed");
	check(!c.deleteChip("Odd"), "a chip in use cannot be deleted");
	// Moving input B above A swaps the chip's pins: the wires outside go along with them (the view
	// was fitted to the chip, so grid points go through its camera)
	auto at = [&](float x, float y) { return c.camera().toScreen(ImVec2{x, y}); };
	c.mouseMoved(at(2.6f, 6.5f));
	c.mousePressed(Button::Left, at(2.6f, 6.5f), false);
	c.mouseMoved(at(2.6f, 3.5f));
	c.mouseMoved(at(2.6f, 0.5f));
	c.mouseReleased(Button::Left, at(2.6f, 0.5f));
	check(c.circuit().components[1].pos == Point{2, 0}, "input B moved up inside the chip");
	c.leaveTo(0);
	check(c.editPath().empty(), "back in the main circuit");
	const Wire* fromS1 = nullptr;
	for (const Wire& w : c.document().main.wires) {
		if (w.from.component == s1) {
			fromS1 = &w;
		}
	}
	check(fromS1 && fromS1->to.component == oddId && fromS1->to.pin == 1,
	      "the wire to input A follows it to the second pin");
	check(c.pinValue(ledOut, 0) == Value::of(1, 1), "and the circuit still works");

	// Renaming the open chip and undoing it keeps the chip open (under its old name), redo too
	c.enterChip("Odd");
	check(c.renameCurrentChip("Parity"), "the open chip is renamed");
	check(c.editPath() == std::vector<std::string>{"Parity"} && c.document().library.find("Parity"),
	      "and stays open under its new name");
	check(!c.renameCurrentChip("Parity") && !c.renameCurrentChip(""), "the same or an empty name is refused");
	c.undo();
	check(c.editPath() == std::vector<std::string>{"Odd"} && c.document().library.find("Odd") &&
	          !c.document().library.find("Parity"),
	      "undo gives the old name back and the chip stays open");
	c.redo();
	check(c.editPath() == std::vector<std::string>{"Parity"}, "redo renames it again, still open");
	c.undo();

	while (c.canUndo() && c.document().library.find("Odd")) {
		c.undo();
	}
	check(c.editPath().empty() && !c.document().library.find("Odd"), "undoing the chip's creation leaves it");

	// A new wire with a part in its way goes around it; a free one keeps the usual route
	{
		gui::Editor w;
		w.setRunning(false);
		w.startPlacing(Kind::Switch);
		click(w, 3, 5); // output (4, 5)
		w.startPlacing(Kind::And);
		click(w, 10, 5); // in the way
		w.startPlacing(Kind::Led);
		click(w, 19, 5); // input (18, 5)
		int gate = find(w, Kind::And)->id;
		ImVec2 size =
		    gui::rotatedSize(*find(w, Kind::And), specOf(*find(w, Kind::And), w.document().library));
		Point pos = find(w, Kind::And)->pos;
		drag(w, 4, 5, 18, 5);
		const auto& wires = w.document().main.wires;
		check(wires.size() == 1 && !wires[0].bends.empty(), "the wire bends around the gate");
		std::vector<Point> path = gui::wirePath(w.document().main, w.document().library, wires[0]);
		bool clear = true;
		for (size_t i = 1; i < path.size(); i++) {
			Point a = path[i - 1], b = path[i];
			for (Point p = a; p != b;) {
				p = {p.x + (b.x > a.x) - (b.x < a.x), p.y + (b.y > a.y) - (b.y < a.y)};
				clear = clear && !(p.x >= pos.x && p.x <= pos.x + static_cast<int>(size.x) && p.y >= pos.y &&
				                   p.y <= pos.y + static_cast<int>(size.y));
			}
		}
		check(clear, std::format("and stays off it (part {})", gate));
		check(path.size() <= 6, std::format("with few bends ({})", path.size() - 2));
		w.undo();
		w.selectAll();
		check(!w.canTidy() || w.document().main.wires.empty(), "nothing to tidy without wires");
	}

	// Tidy wires on every example: no wires of different signals on top of each other afterwards,
	// every wire still there, bends kept low
	for (const auto& entry : std::filesystem::directory_iterator(LOGICSIM_EXAMPLES_DIR)) {
		if (entry.path().extension() != ".json") {
			continue;
		}
		gui::Editor example;
		std::string error;
		example.open(entry.path(), error);
		size_t wires = example.document().main.wires.size();
		example.selectAll();
		int tidied = example.canTidy() ? example.tidyWires() : 0;
		std::string name = entry.path().filename().string();
		check(tidied == static_cast<int>(wires),
		      std::format("{}: all {} wires tidied ({})", name, wires, tidied));
		check(example.overlaps().empty(),
		      std::format("{}: no overlaps after tidying ({})", name, example.overlaps().size()));
		size_t most = 0;
		for (const Wire& wire : example.document().main.wires) {
			most = std::max(most, wire.bends.size());
		}
		check(most <= 8, std::format("{}: at most 8 bends in a wire ({})", name, most));
		example.undo();
		check(example.document().main.wires.size() == wires, name + ": one undo takes it back");
	}

	// The example circuits have no wires of different signals on top of each other
	for (const auto& entry : std::filesystem::directory_iterator(LOGICSIM_EXAMPLES_DIR)) {
		if (entry.path().extension() != ".json") {
			continue;
		}
		gui::Editor example;
		std::string error;
		bool opened = example.open(entry.path(), error);
		std::string name = entry.path().filename().string();
		check(opened, std::format("{} opens: {}", name, error));
		check(example.overlaps().empty(),
		      std::format("{}: no overlapping wires ({})", name, example.overlaps().size()));
	}

	// Every lesson circuit (start and solutions) is laid out cleanly: no wires of different signals on
	// top of each other, no parts on top of each other
	{
		logic::Course course = logic::loadCourse(LOGICSIM_LESSONS_DIR);
		int circuits = 0;
		auto layout = [&](const logic::Document& doc, const std::string& where) {
			gui::Editor e;
			e.load(doc, where);
			check(e.overlaps().empty(),
			      std::format("{}: no overlapping wires ({})", where, e.overlaps().size()));
			const auto& parts = doc.main.components;
			auto box = [&](const Component& c) {
				ImVec2 size = gui::rotatedSize(c, specOf(c, doc.library));
				return std::array<float, 4>{static_cast<float>(c.pos.x), static_cast<float>(c.pos.y),
				                            static_cast<float>(c.pos.x) + size.x,
				                            static_cast<float>(c.pos.y) + size.y};
			};
			for (size_t i = 0; i < parts.size(); i++) {
				for (size_t k = i + 1; k < parts.size(); k++) {
					auto a = box(parts[i]), b = box(parts[k]);
					bool apart = a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
					check(apart,
					      std::format("{}: parts {} and {} do not overlap", where, parts[i].id, parts[k].id));
				}
			}
			circuits++;
		};
		for (const logic::Lesson& lesson : course.lessons) {
			layout(lesson.start, lesson.id + " start");
			for (size_t i = 0; i < lesson.steps.size(); i++) {
				if (lesson.steps[i].solution) {
					layout(*lesson.steps[i].solution, std::format("{} step {}", lesson.id, i + 1));
				}
			}
		}
		check(circuits > 50, std::format("all lesson circuits looked at ({})", circuits));
	}

	// A document without a file (a lesson's start circuit): shown unmodified, under its own name
	{
		gui::Editor lesson;
		logic::Document start;
		start.main.add(Kind::Switch, 2, 2, defaultProps(Kind::Switch), "A");
		lesson.load(start, "Your first circuit");
		check(!lesson.modified() && lesson.path().empty(), "a loaded lesson is unmodified and has no file");
		check(lesson.circuit().name == "Your first circuit" && lesson.circuit().components.size() == 1,
		      "it shows the start circuit under the lesson's name");
		check(!lesson.canUndo(), "and there is nothing to undo");
	}

	// A lesson: locked parts, steps noticed when done, progress saved, Show me / Start over undoable
	{
		std::filesystem::path folder = std::filesystem::temp_directory_path() / "logicsim-lesson-test";
		std::filesystem::remove_all(folder);
		gui::Learn learn(LOGICSIM_LESSONS_DIR, folder / "progress.json");
		const logic::Lesson* lesson = learn.course().find("and-gate");
		if (check(lesson != nullptr, "the AND lesson is there")) {
			gui::Editor l;
			l.setRunning(false);
			l.load(lesson->start, lesson->title);
			l.setLocked({lesson->locked.begin(), lesson->locked.end()});
			gui::LessonPanel panel(*lesson, 0);
			panel.update(l.document(), l.revision(), learn);
			check(learn.progress().of("and-gate").steps == 0, "step 1 is not done at the start");

			// Locked parts: not deleted, not moved, not turned
			Point aPos = l.circuit().find(1)->pos;
			l.selectAll();
			l.keyPressed(key(sf::Keyboard::Key::R));
			l.keyPressed(key(sf::Keyboard::Key::Delete));
			check(l.circuit().components.size() == 3 && l.circuit().find(1)->rotation == 0,
			      "locked parts are neither deleted nor turned");
			drag(l, static_cast<float>(aPos.x) + 0.6f, static_cast<float>(aPos.y) + 0.5f,
			     static_cast<float>(aPos.x) + 4.6f, static_cast<float>(aPos.y) + 4.5f);
			check(l.circuit().find(1)->pos == aPos, "a locked switch does not move");

			// Placing the AND gate finishes step 1 by itself, and the progress file has it
			l.startPlacing(Kind::And);
			click(l, 11, 5);
			panel.update(l.document(), l.revision(), learn);
			check(learn.progress().of("and-gate").steps == 1, "placing the gate finishes step 1");
			check(logic::loadProgressFile(folder / "progress.json").of("and-gate").steps == 1,
			      "and it is saved");

			// Continuing later starts at step 2 with step 1's solution
			int resume = gui::LessonPanel::resumeStep(*lesson, learn.progress().of("and-gate"));
			check(resume == 1 &&
			          &gui::LessonPanel::resumeCircuit(*lesson, resume) == &*lesson->steps[0].solution,
			      "a lesson continues where it was left, with the circuit of the step before");

			// Step 2 on its own: Show me puts the answer there; it counts as done, and Ctrl+Z takes it back
			gui::LessonPanel second(*lesson, 1);
			size_t wires = l.circuit().wires.size();
			l.replaceDocument(*lesson->steps[1].solution);
			check(l.circuit().name == lesson->title && l.circuit().wires.size() == 3,
			      "Show me shows the answer");
			second.update(l.document(), l.revision(), learn);
			check(learn.progress().completed(*lesson), "the last step done completes the lesson");
			check(gui::LessonPanel::resumeStep(*lesson, learn.progress().of("and-gate")) == 0,
			      "a finished lesson is looked at again from step 1");
			l.undo();
			check(l.circuit().wires.size() == wires, "Ctrl+Z takes the answer back");
			check(l.isLocked(1) && !l.isLocked(4), "the lesson's parts stay locked");
		}
		std::filesystem::remove_all(folder);
	}

	// The tour: steps that wait go on by themselves once the thing is done
	{
		gui::Tour tour;
		gui::TourState s;
		tour.start();
		check(tour.active() && tour.step() == 0 && !tour.update(s), "the welcome step waits for a click");
		tour.next();
		tour.update(s); // the step begins: what is there now does not count
		check(!tour.update(s) && tour.step() == 1, "nothing placed yet");
		s.switches++;
		check(tour.update(s) && tour.step() == 2, "placing a switch goes on");
		tour.update(s);
		s.leds++;
		tour.update(s);
		tour.update(s);
		s.wires++;
		tour.update(s);
		check(tour.step() == 4,
		      std::format("an LED and a wire go on to flipping the switch ({})", tour.step()));
		tour.update(s);
		s.ledLit = true;
		tour.update(s);
		tour.update(s);
		s.running = false;
		check(tour.update(s) && tour.step() == 6, "pausing goes on");
		check(!tour.update(s) && tour.step() == 6, "a step without waiting needs Next");
		tour.back();
		check(tour.step() == 5, "Back");
		while (tour.active()) {
			tour.next();
		}
		check(!tour.active(), "Next on the last step ends the tour");
		gui::Tour already;
		gui::TourState lit;
		lit.ledLit = true;
		already.start(4);
		already.update(lit);
		check(!already.update(lit) && already.step() == 4,
		      "a light that was on before the step does not count");
	}

	// The timing diagram: signals are added once per net, follow edits, undo and saving, and record
	{
		gui::Editor t;
		t.setRunning(false);
		logic::Document doc;
		int a = doc.main.add(Kind::Switch, 0, 0);
		doc.main.find(a)->label = "A";
		int n = doc.main.add(Kind::Not, 4, 0);
		int y = doc.main.add(Kind::Led, 8, 0);
		connect(doc.main, doc.library, a, "out", n, "in");
		connect(doc.main, doc.library, n, "out", y, "in");
		t.load(doc, "timing");
		check(t.addSignalOf(a) && t.timingSignals().size() == 1, "a switch's signal is added");
		check(!t.addSignal({n, 0}), "the same net again (the NOT's input) is not added twice");
		check(t.addSignalOf(y) && t.timingSignals().back().pin == PinRef{y, 0},
		      "an LED's input is its signal");
		check(t.signalName(0) == "A" && t.signalName(1) == "LED 3",
		      std::format("names: {}, {}", t.signalName(0), t.signalName(1)));
		t.renameSignal(1, "Y");
		t.moveSignal(1, -1);
		check(t.signalName(0) == "Y" && t.signalName(1) == "A", "renamed and moved up");
		t.undo();
		t.undo();
		check(t.signalName(0) == "A" && t.signalName(1) == "LED 3", "undo takes both back");
		t.redo();

		const logic::History* h = t.signalHistory(1);
		check(h != nullptr && !h->changes.empty(), "the LED is recorded");
		t.selectLabel("A");
		t.runTicks(5);
		logic::Tick before = t.time();
		ImVec2 onA = t.camera().toScreen(ImVec2{1.f, 1.f}); // flip A (the view was fitted to the circuit)
		t.mouseMoved(onA);
		t.mousePressed(Button::Left, onA, false);
		t.mouseReleased(Button::Left, onA);
		t.runTicks(5);
		h = t.signalHistory(1);
		check(h != nullptr && h->changes.back().tick == before + 1 && h->changes.back().value.bits == 0,
		      std::format("the LED goes off a tick after A flips ({} changes)", h ? h->changes.size() : 0));
		t.resetSimulation();
		check(t.signalHistory(1)->changes.front().tick == 0 && t.time() == 0,
		      "reset starts the diagram again");

		std::filesystem::path file = std::filesystem::temp_directory_path() / "logicsim_timing_test.json";
		std::string error;
		check(t.save(file, error), "saves: " + error);
		gui::Editor again;
		check(again.open(file, error) && again.timingSignals() == t.timingSignals(), "the signals are saved");
		std::filesystem::remove(file);

		t.selectLabel("A");
		t.deleteSelection();
		check(t.timingSignals().size() == 1, "deleting a part removes its signal");
		t.removeSignal(0);
		check(t.timingSignals().empty(), "removed");
	}

	return test::report("editor_test");
}
