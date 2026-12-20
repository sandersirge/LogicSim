#pragma once

// The circuit editor: the document with undo/redo, the selection, mouse and keyboard editing on
// the canvas, and the live simulation (recompiled whenever the circuit changes, keeping the state
// of the parts that are still there).
#include "core/compiler.hpp"
#include "core/simulator.hpp"
#include "gui/draw.hpp"
#include "gui/geometry.hpp"

#include <SFML/Window/Event.hpp>

#include <compare>
#include <filesystem>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace gui {

class Editor {
public:
	Editor();

	// --- Document
	const logic::Document& document() const { return doc_; }
	void newDocument();
	bool open(const std::filesystem::path& path, std::string& error);
	// Shows a document that has no file yet (a lesson's start circuit), unmodified
	void load(logic::Document document, const std::string& name);
	// Puts another document in place of this one as one undoable change, keeping its name and file
	// (a lesson's "Show me" and "Start over")
	void replaceDocument(logic::Document document);
	// Parts of the main circuit a lesson gives: they work (switches can be clicked) but cannot be
	// moved, turned, changed or deleted. Cleared by New, Open and load().
	void setLocked(std::set<int> ids) { locked_ = std::move(ids); }
	bool isLocked(int id) const { return editPath_.empty() && locked_.contains(id); }
	// Goes up by one whenever the circuit is recompiled (lessons check it again then)
	std::uint64_t revision() const { return revision_; }
	bool save(const std::filesystem::path& path, std::string& error);
	const std::filesystem::path& path() const { return path_; }
	bool modified() const { return modified_; }
	std::vector<std::string> loadWarnings;

	// --- Editing
	void startPlacing(logic::Kind kind);
	// The kind of part being placed, if any
	std::optional<logic::Kind> placingKind() const {
		return mode_ == Mode::Placing ? std::optional(placeKind_) : std::nullopt;
	}
	bool placing() const { return mode_ == Mode::Placing; }
	void cancel(); // stop placing / wiring, clear the selection
	void undo();
	void redo();
	bool canUndo() const { return !undo_.empty(); }
	bool canRedo() const { return !redo_.empty(); }
	void deleteSelection();
	void rotateSelection();
	void selectAll();
	// Moves the selection by grid steps (the arrow keys); several in a row are one undo step
	void nudge(int dx, int dy);
	// Editing a part's text on the canvas: a note's text, a tunnel's name, else the label
	bool canEditText(int id) const;
	std::string textOf(int id) const;
	void setText(int id, const std::string& text); // one undo step
	// Opens the field over the selected part (F2), and draws it (every frame)
	void editText();
	void textField();
	// Selects the parts with this label in the circuit on screen; false when there is none
	bool selectLabel(const std::string& label);
	void copySelection();
	void cut();
	// Pastes next to the original, or with its top left corner at a grid point
	void paste(std::optional<ImVec2> at = std::nullopt);
	void duplicate();
	// Routes the selected wires (and those between selected parts) again around parts and other
	// signals' wires; how many
	int tidyWires();
	bool canTidy() const;
	bool hasSelection() const { return !selected_.empty() || selectedWire_ >= 0; }
	bool canPaste() const { return !clipboard_.components.empty(); }

	// --- Chips
	// The circuit being edited: the main circuit, or the inside of a chip (editPath() leads to it)
	const Circuit& circuit() const { return current(); }
	// Chip names from the main circuit down to the chip being edited (empty: the main circuit)
	const std::vector<std::string>& editPath() const { return editPath_; }
	// Opens a chip to edit its inside (its input pins can be clicked to try it out)
	void enterChip(const std::string& name);
	// Renames the chip being edited (one undo step); false when the name is empty or taken
	bool renameCurrentChip(const std::string& name);
	// Goes back up to the given depth of editPath() (0: the main circuit)
	void leaveTo(size_t depth);
	// Whether an instance of the chip can be placed here (a chip cannot contain itself)
	bool canPlace(std::string_view chip) const;
	void startPlacingChip(const std::string& name);
	// Makes a chip of the selection and adds it to the library; returns an error message or ""
	std::string createChip(const std::string& name, const std::string& color, const std::string& description);
	// Removes an unused chip from the library; false when it is used or open
	bool deleteChip(const std::string& name);
	// Adds the chips of another file; returns messages about chips that had to be renamed
	std::vector<std::string> importChips(const logic::Library& library);
	// A double click: opens the chip under the mouse
	void doubleClicked(ImVec2 screen); // (or edits the text of the part under it)

	// --- Canvas input (screen coordinates)
	void mousePressed(sf::Mouse::Button button, ImVec2 screen, bool shift);
	void mouseReleased(sf::Mouse::Button button, ImVec2 screen);
	void mouseMoved(ImVec2 screen);
	void wheel(float delta, ImVec2 screen);
	// Keys for the canvas; true when handled
	bool keyPressed(const sf::Event::KeyPressed& key);
	void setCanvas(ImVec2 min, ImVec2 max) {
		canvasMin_ = min;
		canvasMax_ = max;
	}
	void fitView();
	void zoomBy(float factor); // around the middle of the view
	// Selects a part and shows it in the middle, at least at 100%
	void goTo(int id);
	// Whether the overview has something to show: part of the circuit is out of view
	bool partsOutOfView() const;
	// The overview between min and max: the whole circuit, and a frame around what is in view.
	void drawMinimap(ImDrawList* list, ImVec2 min, ImVec2 max) const;
	// A click there: that place moves to the middle of the view
	void minimapClicked(ImVec2 min, ImVec2 max, ImVec2 at);
	const Camera& camera() const { return camera_; }

	// --- Simulation
	void update(float seconds);
	bool running() const { return running_; }
	void setRunning(bool running) { running_ = running; }
	void stepTick();
	void stepEvent();
	void resetSimulation();
	float ticksPerSecond = 20.f;
	logic::Tick time() const { return sim_.now(); }
	bool oscillating() const { return oscillating_; }
	const logic::Compiled& compiled() const { return compiled_; }
	std::size_t eventsPerSecond() const { return eventsPerSecond_; }
	logic::Value pinValue(int component, int pin) const;
	const std::set<int>& selection() const { return selected_; }
	// Where wires of different signals run on top of each other (they are not connected)
	const std::vector<Segment>& overlaps() const { return overlaps_; }
	// Shared wires (buses) whose drivers drive different values now
	std::size_t conflicts() const { return sim_.conflicts().size(); }

	// --- Timing diagram: the main circuit's signals (none are recorded while a chip is open)
	const std::vector<logic::TimingSignal>& timingSignals() const { return doc_.main.timing; }
	// Adds the net of a pin of the main circuit (an undo step); false when it is shown already or a
	// chip is open
	bool addSignal(PinRef pin);
	// Adds a part's signal: a probe's, LED's or output pin's input, otherwise its first output
	bool addSignalOf(int component);
	void removeSignal(size_t index);
	void moveSignal(size_t index, int by); // up (-1) or down (+1)
	void renameSignal(size_t index, const std::string& name);
	// Its name, or "A", "Counter 4.CO" (the part and pin) when it has none
	std::string signalName(size_t index) const;
	int signalWidth(size_t index) const;
	// What was recorded (nullptr while a chip is open or the pin is not connected)
	const logic::History* signalHistory(size_t index) const;
	// Starts every history again (time goes on)
	void clearHistories();
	// What a right click (no drag) was on, since the last call: its menu. `pin` is the signal of a pin
	// or wire, for the timing diagram.
	enum class ContextTarget { Part, Wire, Pin, Empty };
	struct Context {
		ContextTarget target = ContextTarget::Empty;
		std::optional<PinRef> pin;
		ImVec2 world{0.f, 0.f};
	};
	std::optional<Context> takeContext() { return std::exchange(context_, std::nullopt); }
	// A right click there: selects what it is on
	void rightClicked(ImVec2 screen);

	// --- Drawing and panels
	// `still`: for a picture, without the frame that shows that a chip is open
	void draw(ImDrawList* list, bool still = false);
	// The whole circuit between min and max, without what the mouse, the selection or a gesture shows
	void drawPicture(ImDrawList* list, ImVec2 min, ImVec2 max);
	void propertiesPanel();
	// The part (its id) or wire (its index) that a press would act on; a pin has its ring instead
	struct HoverTarget {
		bool wire = false;
		int id = -1;
		auto operator<=>(const HoverTarget&) const = default;
	};
	std::optional<HoverTarget> hoverTarget() const;
	// The signal under the mouse (of a pin or wire): all of it lights up; -1 for none
	int hoverNet() const;
	// The mouse is over the canvas, not over a panel or menu: what is under it lights up
	void setMouseOver(bool over) { mouseOver_ = over; }
	// Text for the status bar about the thing under the mouse
	std::string hoverText() const;

	// Screenshots: run the simulation for this many ticks first
	void runTicks(logic::Tick ticks);

private:
	enum class Mode { Idle, Placing, Moving, Selecting, Wiring, Panning, Pressing, WirePressed };

	// How the simulation goes on after the circuit is recompiled
	enum class Restart {
		Continue, // after an edit: parts that are still there keep their state
		PowerOn,  // a new document or Reset: every wire X, stored values 0
	};

	// Call before changing the document: ends a drag in progress and saves an undo step
	void beginChange();
	void pushUndo(logic::Document before);
	// Ends a mouse gesture in progress: a move so far becomes an undo step (or is reverted), a wire
	// being drawn is dropped, a button held down is let go. Placing goes on.
	void endGesture(bool revert);
	// Call after changing the document: recompiles and continues the simulation
	void changed();
	// Call after only moving or rotating parts (the netlist stays the same)
	void moved();
	void rebuild(Restart restart, bool settle = true);
	// Keeps wires on the same pins (by name) after a component's pins changed
	void remapPins(int id, const ComponentSpec& before);

	ComponentSpec specOf(const Component& c) const { return logic::specOf(c, doc_.library); }
	Circuit& current();
	const Circuit& current() const;
	// After a change inside a chip: wires to its instances follow its pins
	void syncPorts();
	// After undo / redo: leaves chips that no longer exist
	void checkEditPath();
	// The settings of the chip being edited (nothing selected)
	void chipPanel();
	ImVec2 mouseWorld() const { return camera_.toWorld(mouse_); }
	Point snapped(ImVec2 world) const;
	std::optional<PinRef> pinAt(ImVec2 world) const;
	int componentAt(ImVec2 world) const; // id or -1
	int wireAt(ImVec2 world) const;      // index or -1
	bool insideBox(const Component& c, ImVec2 world, float margin = 0.f) const;
	bool isInteractive(const Component& c) const;
	// A click (not a drag) on a switch, input pin bit or button
	bool interact(Component& c, ImVec2 world, bool press);
	void finishWire(PinRef end);
	// The bends for a wire routed around parts and the wires (except wire `skip`) of other signals
	std::vector<Point> autoRoute(const Wire& wire, int skip) const;
	// Starts a new wire from the same source as wire `index`, following it up to the grid point
	// nearest to `world` (a branch)
	void startBranch(int index, ImVec2 world);
	void pasteCircuit(const Circuit& source, Point offset);
	void drawJunctions(ImDrawList* list) const;
	// Moves the light towards the mouse and fades what is hovered, by one frame
	void updateHover();
	float hoverOf(bool wire, int id) const;
	float signalHover(int net) const;
	// Every part (with room for its label) and bend; nullopt when there are none
	std::optional<Bounds> circuitBounds() const;
	void centre(ImVec2 world);
	// The wire layout caches: overlaps (after the netlist or positions change) and junction dots
	// (also while dragging)
	void findOverlaps();
	void findJunctions();
	int overlapAt(ImVec2 world) const; // index into overlaps_ or -1
	// Watches the nets of the timing diagram's signals (after a recompile or a change of them)
	void watchSignals();
	int signalNet(size_t index) const;

	logic::Document doc_;
	std::filesystem::path path_;
	bool modified_ = false;
	// An undo step: the document and the chips open at the time, so that undoing a chip's renaming
	// keeps it open under its old name
	struct Snapshot {
		logic::Document doc;
		std::vector<std::string> editPath;
	};
	std::vector<Snapshot> undo_, redo_;
	void restore(Snapshot snapshot);
	std::set<int> locked_;
	std::uint64_t revision_ = 0;
	// Editing inside chips: the chip names, and for each level above the simulation and the view
	// to go back to
	std::vector<std::string> editPath_;
	std::vector<logic::Simulator> parkedSims_;
	std::vector<Camera> parkedCameras_;
	std::vector<int> ports_; // portIds of the chip being edited, before the latest change
	std::string chipName_;   // the name field of the chip panel
	std::optional<Context> context_;
	// The field over a part on the canvas: the part, its text so far
	int textFor_ = -1;
	bool textOpened_ = false;
	std::string textEdited_;
	// Undo steps and selection after the last nudge: more of them in a row are one undo step
	std::uint64_t changes_ = 0, nudgedChanges_ = 0;
	std::set<int> nudged_;
	// Moves the selected parts, and the bends of the wires between them
	void shiftSelection(int dx, int dy);
	int labelAt(ImVec2 world) const; // the part whose name is there, or -1

	Camera camera_;
	ImVec2 canvasMin_{0, 0}, canvasMax_{800, 600};
	ImVec2 mouse_{0, 0};
	bool mouseOver_ = false;
	Spotlight light_;
	std::map<HoverTarget, float> hovered_; // how much each is lit, 0..1
	std::map<int, float> signals_;         // and each net under the mouse
	std::vector<std::string> hoverPath_;   // the chips open when they were
	Mode mode_ = Mode::Idle;
	Mode beforePan_ = Mode::Idle;
	bool editSnapshot_ = false; // an undo step was saved for the property edit in progress
	int romTextFor_ = -1;
	std::string romText_;
	// The ROM's Assembly tab: the text being edited and what Assemble found wrong
	int romTabFor_ = -1; // the ROM whose tabs were shown last (a ROM with a program opens on Assembly)
	int asmTextFor_ = -1;
	std::string asmText_;
	std::vector<std::string> asmErrors_;
	std::set<int> selected_;
	int selectedWire_ = -1;

	// Placing
	logic::Kind placeKind_ = logic::Kind::And;
	logic::Props placeProps_;
	int placeRotation_ = 0;
	// Moving / selecting / panning
	ImVec2 pressWorld_{0, 0};
	ImVec2 pressScreen_{0, 0};
	Point moved_{0, 0};
	int pressedComponent_ = -1;
	int pressedWire_ = -1;
	bool dragged_ = false;
	logic::Document beforeMove_;
	// Wiring
	PinRef wireStart_;
	std::vector<Point> wireBends_;

	Circuit clipboard_;
	int pasteCount_ = 0;

	logic::Compiled compiled_;
	logic::Simulator sim_;
	std::set<int> errorComponents_;
	std::vector<Segment> overlaps_;
	std::vector<std::pair<Point, PinRef>> junctions_; // where a wire branches, and its source pin
	bool running_ = true;
	double tickDebt_ = 0.0;
	bool oscillating_ = false;
	std::size_t eventsPerSecond_ = 0;
	std::size_t eventCounter_ = 0;
	float eventTimer_ = 0.f;
};

} // namespace gui
