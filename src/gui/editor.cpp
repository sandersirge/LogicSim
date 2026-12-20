#include "gui/editor.hpp"

#include "core/assembler.hpp"
#include "core/json_io.hpp"
#include "core/routing.hpp"
#include "gui/draw.hpp"
#include "gui/theme.hpp"

#include <imgui.h>
#include <imgui_stdlib.h>

#include <algorithm>
#include <cmath>
#include <format>
#include <map>
#include <sstream>
#include <tuple>
#include <utility>

namespace gui {

using logic::Kind;
using logic::Value;

namespace {

constexpr std::size_t EVENT_BUDGET = 300'000; // per frame / per step
constexpr std::size_t MAX_UNDO = 200;
constexpr float DRAG_PIXELS = 4.f;

bool isOutput(const ComponentSpec& spec, int pin) {
	return pin >= 0 && pin < static_cast<int>(spec.pins.size()) && spec.pins[static_cast<size_t>(pin)].output;
}

std::string hexColor(const float rgb[3]) {
	auto c = [](float v) { return static_cast<int>(std::lround(std::clamp(v, 0.f, 1.f) * 255.f)); };
	return std::format("#{:02x}{:02x}{:02x}", c(rgb[0]), c(rgb[1]), c(rgb[2]));
}

} // namespace

Editor::Editor() {
	newDocument();
}

// ----------------------------------------------------------------------------------- Document

void Editor::newDocument() {
	locked_.clear();
	doc_ = {};
	doc_.main.name = "Untitled";
	path_.clear();
	modified_ = false;
	undo_.clear();
	redo_.clear();
	selected_.clear();
	selectedWire_ = -1;
	mode_ = Mode::Idle;
	editPath_.clear();
	parkedSims_.clear();
	parkedCameras_.clear();
	loadWarnings.clear();
	camera_ = {};
	camera_.offset = {canvasMin_.x + 2 * GRID, canvasMin_.y + 2 * GRID};
	rebuild(Restart::PowerOn);
}

bool Editor::open(const std::filesystem::path& path, std::string& error) {
	logic::LoadResult result = logic::loadFile(path);
	if (!result.ok) {
		error = result.error;
		return false;
	}
	std::string name = result.document.main.name.empty() ? path.stem().string() : result.document.main.name;
	load(std::move(result.document), name);
	loadWarnings = std::move(result.warnings);
	path_ = path;
	return true;
}

void Editor::load(logic::Document document, const std::string& name) {
	locked_.clear();
	doc_ = std::move(document);
	doc_.main.name = name;
	loadWarnings.clear();
	path_.clear();
	modified_ = false;
	undo_.clear();
	redo_.clear();
	selected_.clear();
	selectedWire_ = -1;
	mode_ = Mode::Idle;
	editPath_.clear();
	parkedSims_.clear();
	parkedCameras_.clear();
	rebuild(Restart::PowerOn);
	fitView();
}

void Editor::replaceDocument(logic::Document document) {
	endGesture(false);
	if (mode_ == Mode::Placing) {
		mode_ = Mode::Idle;
	}
	if (!editPath_.empty()) {
		leaveTo(0);
	}
	pushUndo(doc_);
	std::string name = doc_.main.name;
	doc_ = std::move(document);
	doc_.main.name = name;
	selected_.clear();
	selectedWire_ = -1;
	rebuild(Restart::PowerOn);
}

bool Editor::save(const std::filesystem::path& path, std::string& error) {
	if (!logic::saveFile(path, logic::saveDocument(doc_), error)) {
		return false;
	}
	path_ = path;
	modified_ = false;
	return true;
}

// ------------------------------------------------------------------------------------ Changes

void Editor::beginChange() {
	endGesture(false);
	pushUndo(doc_);
}

void Editor::pushUndo(logic::Document before) {
	undo_.push_back(Snapshot{std::move(before), editPath_});
	if (undo_.size() > MAX_UNDO) {
		undo_.erase(undo_.begin());
	}
	redo_.clear();
	modified_ = true;
	changes_++;
}

void Editor::endGesture(bool revert) {
	// While panning, the gesture under it is the one to end
	Mode& gesture = mode_ == Mode::Panning ? beforePan_ : mode_;
	switch (gesture) {
	case Mode::Moving:
		if (moved_.x != 0 || moved_.y != 0) {
			if (revert) {
				doc_ = std::move(beforeMove_);
			} else {
				pushUndo(std::move(beforeMove_));
			}
			moved_ = {0, 0};
			moved();
		}
		break;
	case Mode::Pressing:
		// A button held down is let go
		if (Component* c = current().find(pressedComponent_); c != nullptr && c->kind == Kind::Button) {
			interact(*c, mouseWorld(), false);
		}
		break;
	default:
		break;
	}
	if (gesture != Mode::Placing) {
		gesture = Mode::Idle;
	}
	wireBends_.clear();
}

void Editor::changed() {
	syncPorts();
	rebuild(Restart::Continue);
}

void Editor::moved() {
	// Positions do not matter to the netlist of the circuit being edited: no recompile needed.
	// Inside a chip they give the order of its pins, though.
	syncPorts();
	findOverlaps();
}

void Editor::syncPorts() {
	if (editPath_.empty()) {
		return;
	}
	logic::remapChipPins(doc_, editPath_.back(), ports_);
	ports_ = logic::portIds(current());
}

void Editor::findOverlaps() {
	std::vector<std::vector<Point>> paths;
	std::vector<int> nets;
	for (size_t i = 0; i < current().wires.size(); i++) {
		const Wire& w = current().wires[i];
		paths.push_back(wirePath(current(), doc_.library, w));
		int net = compiled_.net(w.from.component, w.from.pin);
		nets.push_back(net >= 0 ? net : -2 - static_cast<int>(i)); // a broken wire is a signal of its own
	}
	overlaps_ = wireOverlaps(paths, nets);
	findJunctions();
}

int Editor::overlapAt(ImVec2 world) const {
	for (size_t i = 0; i < overlaps_.size(); i++) {
		ImVec2 a{static_cast<float>(overlaps_[i].a.x), static_cast<float>(overlaps_[i].a.y)};
		ImVec2 b{static_cast<float>(overlaps_[i].b.x), static_cast<float>(overlaps_[i].b.y)};
		if (distanceToSegment(world, a, b) < 0.3f) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

void Editor::rebuild(Restart restart, bool settle) {
	revision_++;
	compiled_ = logic::compile(current(), doc_.library);
	logic::Simulator next(compiled_.netlist);
	if (restart == Restart::Continue) {
		next.carryOver(sim_);
	}
	sim_ = std::move(next);
	errorComponents_.clear();
	for (const logic::Diagnostic& d : compiled_.diagnostics) {
		if (d.error) {
			errorComponents_.insert(d.component);
		}
	}
	watchSignals();
	tickDebt_ = 0.0;
	oscillating_ = settle && sim_.settle(EVENT_BUDGET) == logic::SettleResult::Oscillating;
	findOverlaps();
}

// ------------------------------------------------------------------------------ Timing diagram

int Editor::signalNet(size_t index) const {
	if (!editPath_.empty() || index >= doc_.main.timing.size()) {
		return -1;
	}
	const PinRef& pin = doc_.main.timing[index].pin;
	return compiled_.net(pin.component, pin.pin);
}

void Editor::watchSignals() {
	for (size_t i = 0; i < doc_.main.timing.size(); i++) {
		if (int net = signalNet(i); net >= 0) {
			sim_.watch(net);
		}
	}
}

bool Editor::addSignal(PinRef pin) {
	if (!editPath_.empty() || doc_.main.find(pin.component) == nullptr) {
		return false;
	}
	// One row per net: a pin on a net that is shown already adds nothing
	int net = compiled_.net(pin.component, pin.pin);
	for (size_t i = 0; i < doc_.main.timing.size(); i++) {
		if (doc_.main.timing[i].pin == pin || (net >= 0 && signalNet(i) == net)) {
			return false;
		}
	}
	beginChange();
	doc_.main.timing.push_back({pin, {}});
	watchSignals();
	return true;
}

bool Editor::addSignalOf(int component) {
	const Component* c = current().find(component);
	if (c == nullptr) {
		return false;
	}
	ComponentSpec spec = specOf(*c);
	bool display = c->kind == Kind::Probe || c->kind == Kind::Led || c->kind == Kind::OutputPin ||
	               c->kind == Kind::HexDisplay;
	for (size_t i = 0; i < spec.pins.size(); i++) {
		if (spec.pins[i].output != display) {
			return addSignal(PinRef{component, static_cast<int>(i)});
		}
	}
	return false;
}

void Editor::removeSignal(size_t index) {
	if (index >= doc_.main.timing.size()) {
		return;
	}
	beginChange();
	doc_.main.timing.erase(doc_.main.timing.begin() + static_cast<long>(index));
}

void Editor::moveSignal(size_t index, int by) {
	auto& timing = doc_.main.timing;
	long to = static_cast<long>(index) + by;
	if (index >= timing.size() || to < 0 || to >= static_cast<long>(timing.size())) {
		return;
	}
	beginChange();
	std::swap(timing[index], timing[static_cast<size_t>(to)]);
}

void Editor::renameSignal(size_t index, const std::string& name) {
	if (index >= doc_.main.timing.size() || doc_.main.timing[index].name == name) {
		return;
	}
	beginChange();
	doc_.main.timing[index].name = name;
}

std::string Editor::signalName(size_t index) const {
	if (index >= doc_.main.timing.size()) {
		return {};
	}
	const logic::TimingSignal& t = doc_.main.timing[index];
	if (!t.name.empty()) {
		return t.name;
	}
	const Component* c = doc_.main.find(t.pin.component);
	if (c == nullptr) {
		return "?";
	}
	std::string base = c->label.empty() ? std::format("{} {}", logic::info(c->kind).name, c->id) : c->label;
	ComponentSpec spec = logic::specOf(*c, doc_.library);
	if (t.pin.pin < 0 || t.pin.pin >= static_cast<int>(spec.pins.size())) {
		return base;
	}
	// The pin is named unless it is the part's only pin of its direction
	const logic::PinSpec& pin = spec.pins[static_cast<size_t>(t.pin.pin)];
	long same =
	    std::ranges::count_if(spec.pins, [&](const logic::PinSpec& p) { return p.output == pin.output; });
	return same == 1 ? base : base + "." + pin.name;
}

int Editor::signalWidth(size_t index) const {
	int net = signalNet(index);
	return net >= 0 ? compiled_.netlist.nets[static_cast<size_t>(net)].width : 1;
}

const logic::History* Editor::signalHistory(size_t index) const {
	int net = signalNet(index);
	return net >= 0 ? sim_.history(net) : nullptr;
}

void Editor::clearHistories() {
	sim_.unwatchAll();
	watchSignals();
}

void Editor::undo() {
	endGesture(false);
	if (undo_.empty()) {
		return;
	}
	redo_.push_back(Snapshot{std::move(doc_), editPath_});
	Snapshot snapshot = std::move(undo_.back());
	undo_.pop_back();
	restore(std::move(snapshot));
}

void Editor::redo() {
	endGesture(false);
	if (redo_.empty()) {
		return;
	}
	undo_.push_back(Snapshot{std::move(doc_), editPath_});
	Snapshot snapshot = std::move(redo_.back());
	redo_.pop_back();
	restore(std::move(snapshot));
}

void Editor::restore(Snapshot snapshot) {
	doc_ = std::move(snapshot.doc);
	// A chip open now that the step renamed: it is open under the name it has there
	if (snapshot.editPath.size() == editPath_.size()) {
		for (size_t i = 0; i < editPath_.size(); i++) {
			if (doc_.library.find(editPath_[i]) == nullptr &&
			    doc_.library.find(snapshot.editPath[i]) != nullptr) {
				editPath_[i] = snapshot.editPath[i];
			}
		}
	}
	checkEditPath();
	std::erase_if(selected_, [&](int id) { return current().find(id) == nullptr; });
	selectedWire_ = -1;
	modified_ = true;
	changes_++;
	rebuild(Restart::Continue);
}

void Editor::remapPins(int id, const ComponentSpec& before) {
	const Component* c = current().find(id);
	if (c == nullptr) {
		return;
	}
	ComponentSpec after = specOf(*c);
	auto remap = [&](PinRef& ref) {
		if (ref.component != id) {
			return true;
		}
		if (ref.pin < 0 || ref.pin >= static_cast<int>(before.pins.size())) {
			return false;
		}
		ref.pin = after.pinIndex(before.pins[static_cast<size_t>(ref.pin)].name);
		return ref.pin >= 0;
	};
	std::erase_if(current().wires, [&](Wire& w) { return !(remap(w.from) && remap(w.to)); });
}

// -------------------------------------------------------------------------------------- Chips

Circuit& Editor::current() {
	return editPath_.empty() ? doc_.main : doc_.library.chips.find(editPath_.back())->second.circuit;
}

const Circuit& Editor::current() const {
	return editPath_.empty() ? doc_.main : doc_.library.chips.find(editPath_.back())->second.circuit;
}

void Editor::checkEditPath() {
	for (size_t i = 0; i < editPath_.size(); i++) {
		if (doc_.library.find(editPath_[i]) == nullptr) {
			leaveTo(i);
			break;
		}
	}
	if (!editPath_.empty()) {
		ports_ = logic::portIds(current());
	}
}

bool Editor::renameCurrentChip(const std::string& name) {
	if (editPath_.empty() || name == editPath_.back()) {
		return false;
	}
	std::string here = editPath_.back();
	logic::Document before = doc_;
	if (!logic::renameChip(doc_, here, name)) {
		return false;
	}
	pushUndo(std::move(before));
	std::ranges::replace(editPath_, here, name);
	return true;
}

void Editor::enterChip(const std::string& name) {
	if (doc_.library.find(name) == nullptr || std::ranges::find(editPath_, name) != editPath_.end()) {
		return;
	}
	endGesture(false);
	if (mode_ == Mode::Placing) {
		mode_ = Mode::Idle;
	}
	parkedSims_.push_back(std::move(sim_));
	parkedCameras_.push_back(camera_);
	editPath_.push_back(name);
	ports_ = logic::portIds(current());
	chipName_ = name;
	selected_.clear();
	selectedWire_ = -1;
	// On its own the chip's input pins are clickable sources: it can be tried out while editing
	rebuild(Restart::PowerOn);
	fitView();
}

void Editor::leaveTo(size_t depth) {
	if (depth >= editPath_.size()) {
		return;
	}
	endGesture(false);
	if (mode_ == Mode::Placing) {
		mode_ = Mode::Idle;
	}
	while (editPath_.size() > depth) {
		editPath_.pop_back();
		sim_ = std::move(parkedSims_.back());
		parkedSims_.pop_back();
		camera_ = parkedCameras_.back();
		parkedCameras_.pop_back();
	}
	ports_ = editPath_.empty() ? std::vector<int>{} : logic::portIds(current());
	if (!editPath_.empty()) {
		chipName_ = editPath_.back();
	}
	selected_.clear();
	selectedWire_ = -1;
	// The circuit goes on where it was left, with the changes made inside the chip
	rebuild(Restart::Continue);
}

bool Editor::canPlace(std::string_view chip) const {
	if (doc_.library.find(chip) == nullptr) {
		return false;
	}
	if (editPath_.empty()) {
		return true;
	}
	// A chip that contains (or is) the one being edited would end up containing itself
	const std::string& here = editPath_.back();
	return chip != here && !doc_.library.uses(chip, here);
}

void Editor::startPlacingChip(const std::string& name) {
	if (!canPlace(name)) {
		return;
	}
	startPlacing(Kind::Chip);
	placeProps_.chip = name;
}

std::string Editor::createChip(const std::string& name, const std::string& color,
                               const std::string& description) {
	if (name.empty()) {
		return "Give the chip a name.";
	}
	if (doc_.library.find(name) != nullptr) {
		return std::format("There is already a chip called \"{}\".", name);
	}
	bool pins = std::ranges::any_of(selected_, [&](int id) {
		const Component* c = current().find(id);
		return c != nullptr && (c->kind == Kind::InputPin || c->kind == Kind::OutputPin);
	});
	if (!pins) {
		return "Select input pins and output pins too: they become the pins of the chip.";
	}
	beginChange();
	logic::ChipDef def = logic::chipFromSelection(current(), selected_);
	def.circuit.name = name;
	def.color = color;
	def.description = description;
	doc_.library.chips[name] = std::move(def);
	changed();
	return {};
}

bool Editor::deleteChip(const std::string& name) {
	if (doc_.library.find(name) == nullptr || logic::countInstances(doc_, name) > 0 ||
	    std::ranges::find(editPath_, name) != editPath_.end()) {
		return false;
	}
	beginChange();
	doc_.library.chips.erase(doc_.library.chips.find(name));
	changed();
	return true;
}

std::vector<std::string> Editor::importChips(const logic::Library& library) {
	endGesture(false);
	logic::Document before = doc_;
	size_t count = doc_.library.chips.size();
	std::vector<std::string> messages = logic::mergeLibrary(doc_.library, library);
	size_t added = doc_.library.chips.size() - count;
	if (added == 0) {
		messages.insert(messages.begin(), "No new chips: they are all here already.");
		return messages;
	}
	pushUndo(std::move(before));
	changed();
	messages.insert(messages.begin(), std::format("{} chip{} imported.", added, added == 1 ? "" : "s"));
	return messages;
}

void Editor::doubleClicked(ImVec2 screen) {
	mouse_ = screen;
	int id = labelAt(mouseWorld());
	bool label = id >= 0;
	if (!label) {
		id = componentAt(mouseWorld());
	}
	const Component* c = id >= 0 ? current().find(id) : nullptr;
	if (c == nullptr) {
		return;
	}
	if (!label && c->kind == Kind::Chip && doc_.library.find(c->props.chip) != nullptr) {
		endGesture(true);
		enterChip(c->props.chip);
	} else if (canEditText(id) && (label || !isInteractive(*c))) { // two quick clicks flip a switch twice
		endGesture(false);
		selected_ = {id};
		editText();
	}
}

// ------------------------------------------------------------------------------ Text in place

int Editor::labelAt(ImVec2 world) const {
	for (const Component& c : current().components) {
		if (c.label.empty() || c.kind == Kind::Text) {
			continue;
		}
		float x = static_cast<float>(c.pos.x), y = static_cast<float>(c.pos.y);
		float width = rotatedSize(c, specOf(c)).x;
		float half = std::max(width, 0.4f * static_cast<float>(c.label.size())) / 2;
		if (std::abs(world.x - x - width / 2) <= half && world.y >= y - 1.f && world.y < y) {
			return c.id;
		}
	}
	return -1;
}

bool Editor::canEditText(int id) const {
	return current().find(id) != nullptr && !isLocked(id);
}

std::string Editor::textOf(int id) const {
	const Component* c = current().find(id);
	if (c == nullptr) {
		return "";
	}
	return c->kind == Kind::Text || c->kind == Kind::Tunnel ? c->props.text : c->label;
}

void Editor::setText(int id, const std::string& text) {
	if (!canEditText(id) || text == textOf(id)) {
		return;
	}
	beginChange();
	Component* c = current().find(id);
	if (c->kind == Kind::Text || c->kind == Kind::Tunnel) {
		c->props.text = text;
		changed(); // a tunnel's name is part of the netlist
	} else {
		c->label = text;
	}
}

void Editor::editText() {
	if (selected_.size() == 1 && canEditText(*selected_.begin())) {
		textFor_ = *selected_.begin();
		textEdited_ = textOf(textFor_);
		textOpened_ = true;
	}
}

void Editor::textField() {
	const Component* c = textFor_ >= 0 ? current().find(textFor_) : nullptr;
	if (c == nullptr) {
		textFor_ = -1;
		return;
	}
	const bool note = c->kind == Kind::Text;
	ImVec2 size = rotatedSize(*c, specOf(*c));
	ImVec2 at{static_cast<float>(c->pos.x) + size.x / 2, static_cast<float>(c->pos.y)};
	if (note || c->kind == Kind::Tunnel) {
		at.y += size.y / 2;
	} else {
		at.y -= 0.5f;
	}
	const ImGuiStyle& style = ImGui::GetStyle();
	ImVec2 text = ImGui::CalcTextSize(textEdited_.c_str());
	ImVec2 field{std::max(text.x + 2 * style.FramePadding.x + 24.f, 120.f),
	             std::max(text.y, ImGui::GetTextLineHeight()) + 2 * style.FramePadding.y + 4.f};
	ImGui::SetNextWindowPos(camera_.toScreen(at), ImGuiCond_Always, {0.5f, 0.5f});
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, {0.f, 0.f});
	ImGui::PushStyleVar(ImGuiStyleVar_FrameBorderSize, 1.5f);
	ImGui::PushStyleColor(ImGuiCol_Border, theme::vec(theme::SELECT));
	ImGui::Begin("Text in place", nullptr,
	             ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_AlwaysAutoResize |
	                 ImGuiWindowFlags_NoSavedSettings | ImGuiWindowFlags_NoMove);
	if (textOpened_) {
		ImGui::SetKeyboardFocusHere();
	}
	// Enter starts a new line in a note (Ctrl+Enter ends it)
	ImGuiInputTextFlags flags = ImGuiInputTextFlags_AutoSelectAll | ImGuiInputTextFlags_EnterReturnsTrue;
	if (note) {
		ImGui::InputTextMultiline("##text", &textEdited_, field, flags);
	} else {
		ImGui::SetNextItemWidth(field.x);
		ImGui::InputText("##text", &textEdited_, flags);
	}
	const bool left = ImGui::IsItemDeactivated();
	ImGui::End();
	ImGui::PopStyleColor();
	ImGui::PopStyleVar(2);
	textOpened_ = false;
	if (left) {
		int id = std::exchange(textFor_, -1);
		if (!ImGui::IsKeyPressed(ImGuiKey_Escape)) {
			setText(id, textEdited_);
		}
	}
}

// ---------------------------------------------------------------------------------- Selection

void Editor::cancel() {
	endGesture(true);
	mode_ = Mode::Idle;
	selected_.clear();
	selectedWire_ = -1;
}

void Editor::startPlacing(Kind kind) {
	mode_ = Mode::Placing;
	placeKind_ = kind;
	placeProps_ = logic::defaultProps(kind);
	placeRotation_ = 0;
	selected_.clear();
	selectedWire_ = -1;
}

void Editor::deleteSelection() {
	if (selected_.empty() && selectedWire_ < 0) {
		return;
	}
	beginChange();
	if (selectedWire_ >= 0 && selectedWire_ < static_cast<int>(current().wires.size())) {
		current().wires.erase(current().wires.begin() + selectedWire_);
	}
	for (int id : selected_) {
		if (!isLocked(id)) {
			current().remove(id);
		}
	}
	selected_.clear();
	selectedWire_ = -1;
	changed();
}

void Editor::rotateSelection() {
	// Text notes are always read left to right: they do not turn
	if (mode_ == Mode::Placing) {
		if (placeKind_ != Kind::Text) {
			placeRotation_ = (placeRotation_ + 1) & 3;
		}
		return;
	}
	bool turnable = std::ranges::any_of(selected_, [&](int id) {
		const Component* c = current().find(id);
		return c != nullptr && c->kind != Kind::Text && !isLocked(id);
	});
	if (!turnable) {
		return;
	}
	beginChange();
	for (int id : selected_) {
		if (Component* c = current().find(id); c != nullptr && c->kind != Kind::Text && !isLocked(id)) {
			c->rotation = (c->rotation + 1) & 3;
		}
	}
	moved();
}

bool Editor::selectLabel(const std::string& label) {
	selected_.clear();
	selectedWire_ = -1;
	for (const Component& c : current().components) {
		if (c.label == label) {
			selected_.insert(c.id);
		}
	}
	return !selected_.empty();
}

void Editor::selectAll() {
	selected_.clear();
	for (const Component& c : current().components) {
		selected_.insert(c.id);
	}
	selectedWire_ = -1;
}

void Editor::copySelection() {
	if (selected_.empty()) {
		return;
	}
	clipboard_ = {};
	for (const Component& c : current().components) {
		if (selected_.contains(c.id)) {
			clipboard_.components.push_back(c);
		}
	}
	for (const Wire& w : current().wires) {
		if (selected_.contains(w.from.component) && selected_.contains(w.to.component)) {
			clipboard_.wires.push_back(w);
		}
	}
	pasteCount_ = 0;
}

void Editor::cut() {
	copySelection();
	deleteSelection();
}

void Editor::paste(std::optional<ImVec2> at) {
	if (clipboard_.components.empty()) {
		return;
	}
	if (at) {
		Point corner = snapped(*at);
		int left =
		    std::ranges::min(clipboard_.components, {}, [](const Component& c) { return c.pos.x; }).pos.x;
		int top =
		    std::ranges::min(clipboard_.components, {}, [](const Component& c) { return c.pos.y; }).pos.y;
		pasteCircuit(clipboard_, {corner.x - left, corner.y - top});
		return;
	}
	pasteCount_++;
	pasteCircuit(clipboard_, Point{2 * pasteCount_, 2 * pasteCount_});
}

void Editor::duplicate() {
	copySelection();
	paste();
}

void Editor::pasteCircuit(const Circuit& source, Point offset) {
	beginChange();
	std::map<int, int> ids;
	selected_.clear();
	selectedWire_ = -1;
	for (Component c : source.components) {
		if (c.kind == Kind::Chip && !canPlace(c.props.chip)) {
			continue; // a chip cannot contain itself
		}
		int id = current().nextId++;
		ids[c.id] = id;
		c.id = id;
		c.pos.x += offset.x;
		c.pos.y += offset.y;
		current().components.push_back(c);
		selected_.insert(id);
	}
	for (Wire w : source.wires) {
		if (!ids.contains(w.from.component) || !ids.contains(w.to.component)) {
			continue;
		}
		w.from.component = ids[w.from.component];
		w.to.component = ids[w.to.component];
		for (Point& b : w.bends) {
			b.x += offset.x;
			b.y += offset.y;
		}
		current().wires.push_back(w);
	}
	changed();
}

// -------------------------------------------------------------------------------- Hit testing

Point Editor::snapped(ImVec2 world) const {
	return Point{static_cast<int>(std::lround(world.x)), static_cast<int>(std::lround(world.y))};
}

std::optional<PinRef> Editor::pinAt(ImVec2 world) const {
	std::optional<PinRef> best;
	float bestDistance = 0.45f;
	for (const Component& c : current().components) {
		ComponentSpec spec = specOf(c);
		for (size_t i = 0; i < spec.pins.size(); i++) {
			Point p = pinPosition(c, spec, static_cast<int>(i));
			float d = std::hypot(world.x - static_cast<float>(p.x), world.y - static_cast<float>(p.y));
			if (d < bestDistance) {
				bestDistance = d;
				best = PinRef{c.id, static_cast<int>(i)};
			}
		}
	}
	return best;
}

bool Editor::insideBox(const Component& c, ImVec2 world, float margin) const {
	ComponentSpec spec = specOf(c);
	ImVec2 size = rotatedSize(c, spec);
	float x = static_cast<float>(c.pos.x), y = static_cast<float>(c.pos.y);
	return world.x >= x - margin && world.x <= x + size.x + margin && world.y >= y - margin &&
	       world.y <= y + size.y + margin;
}

int Editor::componentAt(ImVec2 world) const {
	for (auto it = current().components.rbegin(); it != current().components.rend(); ++it) {
		if (insideBox(*it, world, 0.05f)) {
			return it->id;
		}
	}
	return -1;
}

int Editor::wireAt(ImVec2 world) const {
	for (size_t i = 0; i < current().wires.size(); i++) {
		std::vector<Point> path = wirePath(current(), doc_.library, current().wires[i]);
		for (size_t k = 1; k < path.size(); k++) {
			ImVec2 a{static_cast<float>(path[k - 1].x), static_cast<float>(path[k - 1].y)};
			ImVec2 b{static_cast<float>(path[k].x), static_cast<float>(path[k].y)};
			if (distanceToSegment(world, a, b) < 0.25f) {
				return static_cast<int>(i);
			}
		}
	}
	return -1;
}

Value Editor::pinValue(int component, int pin) const {
	int net = compiled_.net(component, pin);
	if (net < 0) {
		return Value::x(1);
	}
	return sim_.value(net);
}

bool Editor::isInteractive(const Component& c) const {
	return c.kind == Kind::Switch || c.kind == Kind::Button || c.kind == Kind::InputPin;
}

bool Editor::interact(Component& c, ImVec2 world, bool press) {
	int prim = compiled_.prim(c.id);
	if (c.kind == Kind::Button) {
		if (prim >= 0) {
			sim_.setSource(prim, Value::of(press ? 1 : 0, 1));
		}
		return true;
	}
	if (press) {
		return false; // switches and pins change on release (a drag moves them instead)
	}
	if (c.kind == Kind::Switch) {
		c.props.value ^= 1;
	} else if (c.kind == Kind::InputPin) {
		ComponentSpec spec = specOf(c);
		// Which bit cell was clicked: undo the rotation
		float dx = world.x - static_cast<float>(c.pos.x), dy = world.y - static_cast<float>(c.pos.y);
		float w = static_cast<float>(spec.w), h = static_cast<float>(spec.h);
		float x = dx;
		switch (c.rotation & 3) {
		case 1:
			x = dy;
			break;
		case 2:
			x = w - dx;
			break;
		case 3:
			x = w - dy;
			break;
		default:
			break;
		}
		(void)h;
		int width = c.props.width;
		int cell = std::clamp(static_cast<int>(x / (w / static_cast<float>(width))), 0, width - 1);
		c.props.value ^= std::uint32_t{1} << (width - 1 - cell);
	} else {
		return false;
	}
	modified_ = true;
	if (prim >= 0) {
		sim_.setSource(prim, Value::of(c.props.value, c.props.width));
	}
	return true;
}

// --------------------------------------------------------------------------------- Mouse input

void Editor::mousePressed(sf::Mouse::Button button, ImVec2 screen, bool shift) {
	mouse_ = screen;
	ImVec2 world = mouseWorld();
	pressScreen_ = screen;
	pressWorld_ = world;
	dragged_ = false;

	if (button == sf::Mouse::Button::Right || button == sf::Mouse::Button::Middle) {
		beforePan_ = mode_;
		mode_ = Mode::Panning;
		return;
	}
	if (button != sf::Mouse::Button::Left) {
		return;
	}

	if (mode_ == Mode::Placing) {
		if (placeKind_ == Kind::Chip && !canPlace(placeProps_.chip)) {
			mode_ = Mode::Idle;
			return;
		}
		logic::Props props = placeProps_;
		Component probe{0, placeKind_, {}, placeRotation_, {}, props};
		ComponentSpec spec = specOf(probe);
		ImVec2 size = rotatedSize(probe, spec);
		Point at = snapped({world.x - size.x / 2, world.y - size.y / 2});
		beginChange();
		int id = current().add(placeKind_, at.x, at.y, props);
		current().find(id)->rotation = placeRotation_;
		changed();
		if (!shift) {
			mode_ = Mode::Idle;
			selected_ = {id};
		}
		return;
	}

	if (mode_ == Mode::Wiring) {
		if (std::optional<PinRef> pin = pinAt(world)) {
			finishWire(*pin);
		} else {
			wireBends_.push_back(snapped(world));
		}
		return;
	}

	if (std::optional<PinRef> pin = pinAt(world)) {
		mode_ = Mode::Wiring;
		wireStart_ = *pin;
		wireBends_.clear();
		selected_.clear();
		selectedWire_ = -1;
		return;
	}

	int id = componentAt(world);
	if (id >= 0) {
		Component* c = current().find(id);
		selectedWire_ = -1;
		pressedComponent_ = id;
		if (isInteractive(*c) && !shift) {
			mode_ = Mode::Pressing;
			interact(*c, world, true);
			return;
		}
		if (shift) {
			if (!selected_.erase(id)) {
				selected_.insert(id);
			}
		} else if (!selected_.contains(id)) {
			selected_ = {id};
		}
		mode_ = Mode::Moving;
		beforeMove_ = doc_;
		moved_ = {0, 0};
		return;
	}

	int wire = wireAt(world);
	if (wire >= 0) {
		// A click selects the wire, a drag starts a branch from it
		selected_.clear();
		selectedWire_ = wire;
		pressedWire_ = wire;
		mode_ = Mode::WirePressed;
		return;
	}

	if (!shift) {
		selected_.clear();
	}
	selectedWire_ = -1;
	mode_ = Mode::Selecting;
}

void Editor::mouseMoved(ImVec2 screen) {
	ImVec2 previous = mouse_;
	mouse_ = screen;
	if (std::hypot(screen.x - pressScreen_.x, screen.y - pressScreen_.y) > DRAG_PIXELS) {
		dragged_ = true;
	}
	switch (mode_) {
	case Mode::WirePressed:
		if (dragged_) {
			startBranch(pressedWire_, pressWorld_);
		}
		break;
	case Mode::Panning:
		camera_.offset.x += screen.x - previous.x;
		camera_.offset.y += screen.y - previous.y;
		break;
	case Mode::Pressing:
		if (dragged_) {
			// Dragging a switch moves it
			Component* c = current().find(pressedComponent_);
			if (c && c->kind == Kind::Button) {
				interact(*c, mouseWorld(), false);
			}
			if (!selected_.contains(pressedComponent_)) {
				selected_ = {pressedComponent_};
			}
			mode_ = Mode::Moving;
			beforeMove_ = doc_;
			moved_ = {0, 0};
		}
		[[fallthrough]];
	case Mode::Moving: {
		ImVec2 world = mouseWorld();
		Point total = snapped({world.x - pressWorld_.x, world.y - pressWorld_.y});
		int dx = total.x - moved_.x, dy = total.y - moved_.y;
		if (dx == 0 && dy == 0) {
			break;
		}
		shiftSelection(dx, dy);
		moved_ = total;
		findJunctions();
		break;
	}
	default:
		break;
	}
}

void Editor::shiftSelection(int dx, int dy) {
	auto moves = [&](int id) { return selected_.contains(id) && !isLocked(id); };
	for (int id : selected_) {
		if (Component* c = current().find(id); c != nullptr && moves(id)) {
			c->pos.x += dx;
			c->pos.y += dy;
		}
	}
	for (Wire& w : current().wires) {
		if (moves(w.from.component) && moves(w.to.component)) {
			for (Point& b : w.bends) {
				b.x += dx;
				b.y += dy;
			}
		}
	}
}

void Editor::nudge(int dx, int dy) {
	if (mode_ != Mode::Idle || std::ranges::all_of(selected_, [&](int id) { return isLocked(id); })) {
		return;
	}
	if (nudgedChanges_ != changes_ || nudged_ != selected_) {
		beginChange();
	}
	shiftSelection(dx, dy);
	moved();
	nudgedChanges_ = changes_;
	nudged_ = selected_;
}

void Editor::rightClicked(ImVec2 screen) {
	ImVec2 world = camera_.toWorld(screen);
	context_ = Context{ContextTarget::Empty, std::nullopt, world};
	if (std::optional<PinRef> pin = pinAt(world)) {
		context_->target = ContextTarget::Pin;
		context_->pin = pin;
	} else if (int part = componentAt(world); part >= 0) {
		if (!selected_.contains(part)) {
			selected_ = {part};
		}
		selectedWire_ = -1;
		context_->target = ContextTarget::Part;
	} else if (int wire = wireAt(world); wire >= 0) {
		selected_.clear();
		selectedWire_ = wire;
		context_->target = ContextTarget::Wire;
		context_->pin = current().wires[static_cast<size_t>(wire)].from;
	}
}

void Editor::mouseReleased(sf::Mouse::Button button, ImVec2 screen) {
	mouse_ = screen;
	ImVec2 world = mouseWorld();
	if (mode_ == Mode::Panning &&
	    (button == sf::Mouse::Button::Right || button == sf::Mouse::Button::Middle)) {
		mode_ = beforePan_;
		if (!dragged_ && button == sf::Mouse::Button::Right) {
			// A right click (no drag) cancels wiring / placing, else it opens a menu
			if (mode_ == Mode::Wiring || mode_ == Mode::Placing) {
				mode_ = Mode::Idle;
				wireBends_.clear();
			} else {
				rightClicked(screen);
			}
		}
		return;
	}
	if (button != sf::Mouse::Button::Left) {
		return;
	}
	if (mode_ == Mode::Panning) {
		// The left button let go while panning: a drag under the panning ends here
		if (beforePan_ == Mode::Moving || beforePan_ == Mode::Pressing || beforePan_ == Mode::Selecting ||
		    beforePan_ == Mode::WirePressed) {
			endGesture(false);
		}
		return;
	}
	switch (mode_) {
	case Mode::Moving:
		endGesture(false); // the move becomes an undo step
		break;
	case Mode::WirePressed:
		mode_ = Mode::Idle;
		break;
	case Mode::Pressing:
		if (Component* c = current().find(pressedComponent_)) {
			interact(*c, world, false);
			selected_ = {pressedComponent_};
		}
		mode_ = Mode::Idle;
		break;
	case Mode::Selecting: {
		ImVec2 lo{std::min(world.x, pressWorld_.x), std::min(world.y, pressWorld_.y)};
		ImVec2 hi{std::max(world.x, pressWorld_.x), std::max(world.y, pressWorld_.y)};
		for (const Component& c : current().components) {
			ComponentSpec spec = specOf(c);
			ImVec2 size = rotatedSize(c, spec);
			float x = static_cast<float>(c.pos.x), y = static_cast<float>(c.pos.y);
			if (x < hi.x && x + size.x > lo.x && y < hi.y && y + size.y > lo.y) {
				selected_.insert(c.id);
			}
		}
		mode_ = Mode::Idle;
		break;
	}
	case Mode::Wiring:
		if (dragged_) {
			std::optional<PinRef> pin = pinAt(world);
			if (pin && !(*pin == wireStart_)) {
				finishWire(*pin);
			} else if (!pin) {
				// Released on empty grid: keep drawing, the release point is a bend
				wireBends_.push_back(snapped(world));
			}
		}
		break;
	default:
		break;
	}
}

std::vector<Point> Editor::autoRoute(const Wire& wire, int skip) const {
	const Component* a = current().find(wire.from.component);
	const Component* b = current().find(wire.to.component);
	if (a == nullptr || b == nullptr) {
		return {};
	}
	// The wires and pins of the two ends' signals may touch it; everything else is in the way
	int netA = compiled_.net(wire.from.component, wire.from.pin);
	int netB = compiled_.net(wire.to.component, wire.to.pin);
	auto other = [&](int net) { return net < 0 || (net != netA && net != netB); };
	auto boxOf = [&](const Component& c) {
		ImVec2 size = rotatedSize(c, specOf(c));
		return logic::Box{c.pos.x, c.pos.y, c.pos.x + static_cast<int>(size.x),
		                  c.pos.y + static_cast<int>(size.y)};
	};
	logic::RouteRequest request;
	request.from = pinPosition(*a, specOf(*a), wire.from.pin);
	request.to = pinPosition(*b, specOf(*b), wire.to.pin);
	request.fromFacing = logic::facingOf(request.from, boxOf(*a));
	request.toFacing = logic::facingOf(request.to, boxOf(*b));
	std::vector<std::vector<Point>> others;
	for (size_t i = 0; i < current().wires.size(); i++) {
		const Wire& w = current().wires[i];
		if (static_cast<int>(i) != skip && other(compiled_.net(w.from.component, w.from.pin))) {
			others.push_back(wirePath(current(), doc_.library, w));
		}
	}
	std::vector<Point> pins;
	for (const Component& c : current().components) {
		if (c.kind == Kind::Text) {
			request.notes.push_back(boxOf(c)); // a wire may cross a note, but would rather not
			continue;
		}
		request.parts.push_back(boxOf(c));
		ComponentSpec spec = specOf(c);
		for (size_t i = 0; i < spec.pins.size(); i++) {
			if (other(compiled_.net(c.id, static_cast<int>(i)))) {
				pins.push_back(pinPosition(c, spec, static_cast<int>(i)));
			}
		}
	}
	request.others = others;
	request.avoid = pins;
	if (std::optional<logic::Route> found = logic::route(request)) {
		// The usual route needs no bends stored: it follows the wire's ends when they move
		return found->corners == wirePath(request.from, request.to, {}) ? std::vector<Point>{}
		                                                                : logic::bendsOf(*found);
	}
	// Nothing within reach: at least keep off the other signals' wires where a column allows
	return routeAround(request.from, request.to, others, pins);
}

bool Editor::canTidy() const {
	if (selectedWire_ >= 0) {
		return true;
	}
	return std::ranges::any_of(current().wires, [&](const Wire& w) {
		return selected_.contains(w.from.component) && selected_.contains(w.to.component);
	});
}

int Editor::tidyWires() {
	std::vector<size_t> chosen;
	for (size_t i = 0; i < current().wires.size(); i++) {
		const Wire& w = current().wires[i];
		if (static_cast<int>(i) == selectedWire_ ||
		    (selected_.contains(w.from.component) && selected_.contains(w.to.component))) {
			chosen.push_back(i);
		}
	}
	if (chosen.empty()) {
		return 0;
	}
	beginChange();
	for (size_t i : chosen) {
		Wire& w = current().wires[i];
		w.bends.clear();
		w.bends = autoRoute(w, static_cast<int>(i));
	}
	changed();
	return static_cast<int>(chosen.size());
}

void Editor::finishWire(PinRef end) {
	if (end == wireStart_) {
		return;
	}
	const Component* a = current().find(wireStart_.component);
	const Component* b = current().find(end.component);
	if (a == nullptr || b == nullptr) {
		mode_ = Mode::Idle;
		return;
	}
	Wire wire{wireStart_, end, wireBends_};
	// Wires go from an output to an input where possible
	if (!isOutput(specOf(*a), wireStart_.pin) && isOutput(specOf(*b), end.pin)) {
		std::swap(wire.from, wire.to);
		std::ranges::reverse(wire.bends);
	}
	if (wire.bends.empty()) {
		wire.bends = autoRoute(wire, -1);
	}
	beginChange();
	current().wires.push_back(std::move(wire));
	wireBends_.clear();
	mode_ = Mode::Idle;
	changed();
}

void Editor::startBranch(int index, ImVec2 world) {
	if (index < 0 || index >= static_cast<int>(current().wires.size())) {
		mode_ = Mode::Idle;
		return;
	}
	const Wire& wire = current().wires[static_cast<size_t>(index)];
	std::vector<Point> path = wirePath(current(), doc_.library, wire);
	if (path.size() < 2) {
		mode_ = Mode::Idle;
		return;
	}
	// The segment that was grabbed, and the grid point on it nearest to the mouse
	size_t segment = 1;
	float best = 1e9f;
	for (size_t k = 1; k < path.size(); k++) {
		ImVec2 a{static_cast<float>(path[k - 1].x), static_cast<float>(path[k - 1].y)};
		ImVec2 b{static_cast<float>(path[k].x), static_cast<float>(path[k].y)};
		float d = distanceToSegment(world, a, b);
		if (d < best) {
			best = d;
			segment = k;
		}
	}
	Point a = path[segment - 1], b = path[segment];
	Point grab = snapped(world);
	if (a.y == b.y) {
		grab = {std::clamp(grab.x, std::min(a.x, b.x), std::max(a.x, b.x)), a.y};
	} else {
		grab = {a.x, std::clamp(grab.y, std::min(a.y, b.y), std::max(a.y, b.y))};
	}
	// The branch follows the wire's corners up to the grab point, then goes its own way
	wireBends_.assign(path.begin() + 1, path.begin() + static_cast<long>(segment));
	if (wireBends_.empty() || !(wireBends_.back() == grab)) {
		wireBends_.push_back(grab);
	}
	wireStart_ = wire.from;
	selectedWire_ = -1;
	mode_ = Mode::Wiring;
}

void Editor::wheel(float delta, ImVec2 screen) {
	camera_.zoomAt(screen, std::pow(1.15f, delta));
}

bool Editor::keyPressed(const sf::Event::KeyPressed& key) {
	using Key = sf::Keyboard::Key;
	if (key.control) {
		switch (key.code) {
		case Key::Z:
			key.shift ? redo() : undo();
			return true;
		case Key::Y:
			redo();
			return true;
		case Key::A:
			selectAll();
			return true;
		case Key::C:
			copySelection();
			return true;
		case Key::X:
			cut();
			return true;
		case Key::V:
			paste();
			return true;
		case Key::D:
			duplicate();
			return true;
		default:
			return false;
		}
	}
	switch (key.code) {
	case Key::Delete:
	case Key::Backspace:
		deleteSelection();
		return true;
	case Key::R:
		rotateSelection();
		return true;
	case Key::Escape:
		cancel();
		return true;
	case Key::Space:
		running_ = !running_;
		return true;
	case Key::Period:
		stepTick();
		return true;
	case Key::Left:
		nudge(key.shift ? -5 : -1, 0);
		return true;
	case Key::Right:
		nudge(key.shift ? 5 : 1, 0);
		return true;
	case Key::Up:
		nudge(0, key.shift ? -5 : -1);
		return true;
	case Key::Down:
		nudge(0, key.shift ? 5 : 1);
		return true;
	case Key::F2:
		editText();
		return true;
	case Key::F:
		fitView();
		return true;
	case Key::Add:
	case Key::Equal:
		zoomBy(1.25f);
		return true;
	case Key::Subtract:
	case Key::Hyphen:
		zoomBy(0.8f);
		return true;
	case Key::Num0:
	case Key::Numpad0:
		zoomBy(1.f / camera_.zoom);
		return true;
	default:
		return false;
	}
}

std::optional<Bounds> Editor::circuitBounds() const {
	if (current().components.empty()) {
		return std::nullopt;
	}
	Bounds bounds{1e9f, 1e9f, -1e9f, -1e9f};
	for (const Component& c : current().components) {
		ImVec2 size = rotatedSize(c, specOf(c));
		float x = static_cast<float>(c.pos.x), y = static_cast<float>(c.pos.y);
		bounds.add({x, y - 1.f}, {x + size.x, y + size.y}); // room for labels
	}
	for (const Wire& w : current().wires) {
		for (Point b : w.bends) {
			ImVec2 at{static_cast<float>(b.x), static_cast<float>(b.y)};
			bounds.add(at, at);
		}
	}
	return bounds;
}

void Editor::centre(ImVec2 world) {
	camera_.offset = {(canvasMin_.x + canvasMax_.x) / 2 - world.x * camera_.scale(),
	                  (canvasMin_.y + canvasMax_.y) / 2 - world.y * camera_.scale()};
}

void Editor::zoomBy(float factor) {
	camera_.zoomAt({(canvasMin_.x + canvasMax_.x) / 2, (canvasMin_.y + canvasMax_.y) / 2}, factor);
}

void Editor::goTo(int id) {
	const Component* c = current().find(id);
	if (c == nullptr) {
		return;
	}
	cancel();
	selected_ = {id};
	camera_.zoom = std::max(camera_.zoom, 1.f);
	ImVec2 size = rotatedSize(*c, specOf(*c));
	centre({static_cast<float>(c->pos.x) + size.x / 2, static_cast<float>(c->pos.y) + size.y / 2});
}

bool Editor::partsOutOfView() const {
	std::optional<Bounds> bounds = circuitBounds();
	ImVec2 a = camera_.toWorld(canvasMin_), b = camera_.toWorld(canvasMax_);
	return bounds && outOfView(*bounds, {a.x, a.y, b.x, b.y});
}

void Editor::minimapClicked(ImVec2 min, ImVec2 max, ImVec2 at) {
	if (std::optional<Bounds> bounds = circuitBounds()) {
		centre(minimapCamera(min, max, *bounds).toWorld(at));
	}
}

void Editor::drawMinimap(ImDrawList* list, ImVec2 min, ImVec2 max) const {
	std::optional<Bounds> bounds = circuitBounds();
	if (!bounds) {
		return;
	}
	const Camera map = minimapCamera(min, max, *bounds);
	list->AddRectFilled(min, max, ImGui::GetColorU32(colors::CANVAS), theme::RADIUS);
	list->PushClipRect(min, max, true);
	for (const Wire& w : current().wires) {
		std::vector<Point> path = wirePath(current(), doc_.library, w);
		ImU32 color = withAlpha(valueColor(pinValue(w.from.component, w.from.pin)), 0.8f);
		for (size_t i = 1; i < path.size(); i++) {
			list->AddLine(map.toScreen(path[i - 1]), map.toScreen(path[i]), ImGui::GetColorU32(color));
		}
	}
	for (const Component& c : current().components) {
		ImVec2 size = rotatedSize(c, specOf(c)), at = map.toScreen(c.pos);
		ImU32 hue =
		    withAlpha(categoryColor(logic::info(c.kind).category), c.kind == Kind::Text ? 0.35f : 0.85f);
		list->AddRectFilled(
		    at, {at.x + std::max(1.5f, size.x * map.scale()), at.y + std::max(1.5f, size.y * map.scale())},
		    ImGui::GetColorU32(selected_.contains(c.id) ? colors::SELECTED : hue));
	}
	ImVec2 a = map.toScreen(camera_.toWorld(canvasMin_)), b = map.toScreen(camera_.toWorld(canvasMax_));
	a = {std::max(a.x, min.x + 1.f), std::max(a.y, min.y + 1.f)};
	b = {std::min(b.x, max.x - 1.f), std::min(b.y, max.y - 1.f)};
	if (a.x < b.x && a.y < b.y) {
		list->AddRectFilled(a, b, ImGui::GetColorU32(withAlpha(colors::SELECTED, 0.1f)));
		list->AddRect(a, b, ImGui::GetColorU32(withAlpha(colors::SELECTED, 0.9f)), 0.f, 0, 1.5f);
	}
	list->PopClipRect();
	list->AddRect(min, max, ImGui::GetColorU32(theme::LINE), theme::RADIUS);
}

void Editor::fitView() {
	std::optional<Bounds> bounds = circuitBounds();
	if (!bounds) {
		camera_.zoom = 1.f;
		camera_.offset = {canvasMin_.x + 2 * GRID, canvasMin_.y + 2 * GRID};
		return;
	}
	const Bounds layout = *bounds;
	camera_ = fittedCamera(canvasMin_, canvasMax_, layout, [&](float scale) {
		Bounds drawn = layout;
		for (const Component& c : current().components) {
			if (c.kind == Kind::Text) {
				ImVec2 size = rotatedSize(c, specOf(c)), note = noteBox(c.props.text, scale).size;
				float x = static_cast<float>(c.pos.x) + size.x / 2,
				      y = static_cast<float>(c.pos.y) + size.y / 2;
				float w = note.x / 2 / scale, h = note.y / 2 / scale;
				drawn.add({x - w, y - h}, {x + w, y + h});
			}
		}
		return drawn;
	});
}

// --------------------------------------------------------------------------------- Simulation

void Editor::update(float seconds) {
	eventTimer_ += seconds;
	if (eventTimer_ >= 1.f) {
		eventsPerSecond_ = eventCounter_;
		eventCounter_ = 0;
		eventTimer_ = 0.f;
	}
	if (!running_) {
		return;
	}
	tickDebt_ += static_cast<double>(ticksPerSecond) * seconds;
	auto ticks = static_cast<logic::Tick>(std::min(tickDebt_, 1e7));
	if (ticks == 0) {
		return;
	}
	tickDebt_ -= static_cast<double>(ticks);
	logic::AdvanceResult result = sim_.advance(ticks, EVENT_BUDGET);
	eventCounter_ += result.events;
	oscillating_ = result.budgetExhausted;
	if (result.budgetExhausted) {
		tickDebt_ = 0.0;
	}
}

void Editor::stepTick() {
	running_ = false;
	logic::AdvanceResult result = sim_.advance(1, EVENT_BUDGET);
	oscillating_ = result.budgetExhausted;
}

void Editor::stepEvent() {
	running_ = false;
	sim_.stepEvent();
}

void Editor::resetSimulation() {
	rebuild(Restart::PowerOn, false);
}

void Editor::runTicks(logic::Tick ticks) {
	sim_.advance(ticks, EVENT_BUDGET * 10);
}

// ------------------------------------------------------------------------------------ Drawing

std::optional<Editor::HoverTarget> Editor::hoverTarget() const {
	ImVec2 world = mouseWorld();
	if (!mouseOver_ || mode_ != Mode::Idle || pinAt(world)) {
		return std::nullopt;
	}
	if (int id = componentAt(world); id >= 0) {
		return HoverTarget{false, id};
	}
	if (int wire = wireAt(world); wire >= 0) {
		return HoverTarget{true, wire};
	}
	return std::nullopt;
}

void Editor::updateHover() {
	if (hoverPath_ != editPath_) {
		hovered_.clear(); // the same ids are other parts there
		signals_.clear();
		hoverPath_ = editPath_;
	}
	if (light_.strength == 0.f) {
		light_.at = mouse_; // it appears where the mouse is
	}
	light_.at = {theme::approach(light_.at.x, mouse_.x), theme::approach(light_.at.y, mouse_.y)};
	light_.strength = theme::approach(light_.strength, mouseOver_ ? 1.f : 0.f);
	light_.time = theme::isAnimated() ? ImGui::GetTime() : -1.0;
	std::optional<HoverTarget> target = hoverTarget();
	if (target) {
		hovered_.try_emplace(*target, 0.f);
	}
	const int net = hoverNet();
	if (net >= 0) {
		signals_.try_emplace(net, 0.f);
	}
	auto fade = [](auto& levels, const auto& lit) {
		for (auto it = levels.begin(); it != levels.end();) {
			it->second = theme::approach(it->second, lit(it->first) ? 1.f : 0.f);
			it = it->second == 0.f ? levels.erase(it) : std::next(it);
		}
	};
	fade(hovered_, [&](const HoverTarget& t) { return target == t; });
	fade(signals_, [&](int n) { return n == net; });
}

int Editor::hoverNet() const {
	if (!mouseOver_ || (mode_ != Mode::Idle && mode_ != Mode::Wiring)) {
		return -1;
	}
	if (std::optional<PinRef> pin = pinAt(mouseWorld())) {
		return compiled_.net(pin->component, pin->pin);
	}
	std::optional<HoverTarget> target = hoverTarget();
	if (!target || !target->wire) {
		return -1;
	}
	const PinRef from = current().wires[static_cast<size_t>(target->id)].from;
	return compiled_.net(from.component, from.pin);
}

float Editor::signalHover(int net) const {
	auto it = signals_.find(net);
	return it == signals_.end() ? 0.f : 0.8f * it->second;
}

float Editor::hoverOf(bool wire, int id) const {
	auto it = hovered_.find(HoverTarget{wire, id});
	return it == hovered_.end() ? 0.f : it->second;
}

void Editor::drawPicture(ImDrawList* list, ImVec2 min, ImVec2 max) {
	const auto shown = std::tuple(camera_, canvasMin_, canvasMax_, selected_, selectedWire_, mode_,
	                              mouseOver_, mouse_, light_, hovered_, signals_);
	setCanvas(min, max);
	fitView();
	selected_.clear();
	selectedWire_ = -1;
	mode_ = Mode::Idle;
	mouseOver_ = false;
	mouse_ = {-1e6f, -1e6f};
	light_ = {};
	hovered_.clear();
	signals_.clear();
	draw(list, true);
	std::tie(camera_, canvasMin_, canvasMax_, selected_, selectedWire_, mode_, mouseOver_, mouse_, light_,
	         hovered_, signals_) = shown;
}

void Editor::draw(ImDrawList* list, bool still) {
	updateHover();
	list->PushClipRect(canvasMin_, canvasMax_, true);
	drawGrid(list, camera_, canvasMin_, canvasMax_, light_);
	const Circuit& circuit = current();
	auto drawPart = [&](const Component& c) {
		Look look;
		look.selected = selected_.contains(c.id);
		look.error = errorComponents_.contains(c.id);
		look.hover = hoverOf(false, c.id);
		if (c.kind == Kind::Tunnel) { // it lights up with the wires of its signal
			look.hover = std::max(look.hover, signalHover(compiled_.net(c.id, 0)));
		}
		look.pinValue = [this, id = c.id](int pin) { return pinValue(id, pin); };
		drawComponent(list, camera_, c, specOf(c), look, doc_.library);
	};

	// Notes are cards under the circuit: they never cover a wire or part
	for (const Component& c : circuit.components) {
		if (c.kind == Kind::Text) {
			drawPart(c);
		}
	}

	// Wires of different signals on top of each other: an orange halo under them
	if (mode_ != Mode::Moving) {
		for (const Segment& s : overlaps_) {
			drawWire(list, camera_, {s.a, s.b}, withAlpha(colors::WARNING, 0.85f), 0.55f);
		}
	}

	for (size_t i = 0; i < circuit.wires.size(); i++) {
		const Wire& w = circuit.wires[i];
		std::vector<Point> path = wirePath(circuit, doc_.library, w);
		Value v = pinValue(w.from.component, w.from.pin);
		float thickness = v.width > 1 ? 0.2f : 0.11f;
		int net = compiled_.net(w.from.component, w.from.pin);
		ImU32 color = net >= 0 && sim_.conflict(net) != 0 ? colors::ERROR : valueColor(v);
		float hover = std::max(hoverOf(true, static_cast<int>(i)), signalHover(net));
		thickness = std::max(1.f / camera_.scale(), thickness) * (1.f + 0.4f * hover);
		auto under = [&](float units, float pixels) {
			return thickness + std::max(units, pixels / camera_.scale());
		};
		if (static_cast<int>(i) == selectedWire_) {
			drawHalo(list, camera_, path, withAlpha(colors::SELECTED, 0.22f), under(0.6f, 9.f));
			drawWire(list, camera_, path, colors::SELECTED, under(0.18f, 3.f));
		} else if (hover > 0.f) {
			drawHalo(list, camera_, path, withAlpha(theme::mix(color, colors::LIT, 0.5f), 0.35f * hover),
			         under(0.4f, 6.f));
		}
		drawWire(list, camera_, path, theme::mix(color, colors::LIT, 0.35f * hover), thickness);
	}

	drawJunctions(list);

	for (const Component& c : circuit.components) {
		if (c.kind != Kind::Text) {
			drawPart(c);
		}
	}

	ImVec2 world = mouseWorld();
	if (mode_ == Mode::Wiring) {
		const Component* start = circuit.find(wireStart_.component);
		if (start != nullptr) {
			Point from = pinPosition(*start, specOf(*start), wireStart_.pin);
			Point to = snapped(world);
			if (std::optional<PinRef> pin = pinAt(world)) {
				const Component* end = circuit.find(pin->component);
				to = pinPosition(*end, specOf(*end), pin->pin);
			}
			drawWire(list, camera_, wirePath(from, to, wireBends_), withAlpha(colors::SELECTED, 0.75f),
			         0.09f);
		}
	}
	if (mode_ == Mode::Placing) {
		Component ghost{0, placeKind_, {}, placeRotation_, {}, placeProps_};
		ComponentSpec spec = specOf(ghost);
		ImVec2 size = rotatedSize(ghost, spec);
		ghost.pos = snapped({world.x - size.x / 2, world.y - size.y / 2});
		Look look;
		look.ghost = true;
		drawComponent(list, camera_, ghost, spec, look, doc_.library);
	}
	if (mode_ == Mode::Selecting) {
		ImVec2 a = camera_.toScreen(pressWorld_), b = mouse_;
		list->AddRectFilled(a, b, withAlpha(colors::SELECTED, 0.1f));
		list->AddRect(a, b, withAlpha(colors::SELECTED, 0.65f));
	}
	if (mode_ == Mode::Idle || mode_ == Mode::Wiring) {
		if (std::optional<PinRef> pin = pinAt(world)) {
			const Component* c = circuit.find(pin->component);
			Point p = pinPosition(*c, specOf(*c), pin->pin);
			list->AddCircleFilled(camera_.toScreen(p), camera_.scale() * 0.3f,
			                      withAlpha(colors::SELECTED, 0.25f));
			list->AddCircle(camera_.toScreen(p), camera_.scale() * 0.3f, colors::SELECTED, 0, 2.f);
		}
	}
	if (!editPath_.empty() && !still) {
		// Inside a chip: a frame around the canvas (the breadcrumbs say which chip)
		list->AddRect({canvasMin_.x + 1.5f, canvasMin_.y + 1.5f}, {canvasMax_.x - 1.5f, canvasMax_.y - 1.5f},
		              withAlpha(colors::SPOTLIGHT, 0.7f), 0.f, 0, 3.f);
	}
	list->PopClipRect();
}

namespace {

// Every grid point a wire passes, in order
std::vector<Point> gridPoints(const std::vector<Point>& path) {
	std::vector<Point> points;
	for (size_t i = 0; i + 1 < path.size(); i++) {
		Point a = path[i], b = path[i + 1];
		int steps = std::max(std::abs(b.x - a.x), std::abs(b.y - a.y));
		for (int k = 0; k < steps; k++) {
			points.push_back({a.x + (b.x - a.x) * k / steps, a.y + (b.y - a.y) * k / steps});
		}
	}
	if (!path.empty()) {
		points.push_back(path.back());
	}
	return points;
}

} // namespace

void Editor::findJunctions() {
	// Wires from the same output that run together and then split get a dot where they split
	const Circuit& circuit = current();
	junctions_.clear();
	std::map<std::pair<int, int>, std::vector<std::vector<Point>>> bySource;
	for (const Wire& w : circuit.wires) {
		bySource[{w.from.component, w.from.pin}].push_back(gridPoints(wirePath(circuit, doc_.library, w)));
	}
	for (const auto& [source, paths] : bySource) {
		for (size_t i = 0; i < paths.size(); i++) {
			for (size_t j = i + 1; j < paths.size(); j++) {
				const std::vector<Point>& a = paths[i];
				const std::vector<Point>& b = paths[j];
				size_t same = 0;
				while (same < a.size() && same < b.size() && a[same] == b[same]) {
					same++;
				}
				if (same > 1 && same < a.size() && same < b.size()) {
					junctions_.push_back({a[same - 1], PinRef{source.first, source.second}});
				}
			}
		}
	}
}

void Editor::drawJunctions(ImDrawList* list) const {
	for (const auto& [at, source] : junctions_) {
		Value v = pinValue(source.component, source.pin);
		float r = camera_.scale() * (v.width > 1 ? 0.22f : 0.17f);
		list->AddCircleFilled(camera_.toScreen(at), r, valueColor(v));
	}
}

std::string Editor::hoverText() const {
	ImVec2 world = mouseWorld();
	if (mouse_.x < canvasMin_.x || mouse_.y < canvasMin_.y || mouse_.x > canvasMax_.x ||
	    mouse_.y > canvasMax_.y) {
		return {};
	}
	if (std::optional<PinRef> pin = pinAt(world)) {
		const Component* c = current().find(pin->component);
		ComponentSpec spec = specOf(*c);
		const logic::PinSpec& p = spec.pins[static_cast<size_t>(pin->pin)];
		Value v = pinValue(pin->component, pin->pin);
		std::string text =
		    std::format("{} pin {} ({}, {} bit{}): {}", logic::info(c->kind).name, p.name,
		                p.output ? "output" : "input", p.width, p.width > 1 ? "s" : "", v.binary());
		if (v.width > 1) {
			text += std::format("  = {}  = {}", v.hex(), v.decimal());
		}
		return text;
	}
	int id = componentAt(world);
	if (id >= 0) {
		const Component* c = current().find(id);
		for (const logic::Diagnostic& d : compiled_.diagnostics) {
			if (d.component == id) {
				return std::format("{}: {}", logic::info(c->kind).name, d.message);
			}
		}
		std::string name(c->kind == Kind::Chip ? c->props.chip : std::string(logic::info(c->kind).name));
		return std::format("{} - {}", name, logic::info(c->kind).tooltip);
	}
	if (mode_ != Mode::Moving && overlapAt(world) >= 0) {
		return "Wires of different signals lie on top of each other here: they are not connected";
	}
	if (int wire = wireAt(world); wire >= 0) {
		const PinRef from = current().wires[static_cast<size_t>(wire)].from;
		if (const Component* c = current().find(from.component)) {
			Value v = pinValue(from.component, from.pin);
			std::string name = !c->label.empty()       ? c->label
			                   : c->kind == Kind::Chip ? c->props.chip
			                                           : std::string(logic::info(c->kind).name);
			ComponentSpec spec = specOf(*c);
			std::string pin = from.pin >= 0 && from.pin < static_cast<int>(spec.pins.size())
			                      ? spec.pins[static_cast<size_t>(from.pin)].name
			                      : "?";
			std::string text = std::format("Signal of {}, pin {}: {}", name, pin, v.binary());
			return v.width > 1 ? text + std::format("  = {}  = {}", v.hex(), v.decimal()) : text;
		}
	}
	return {};
}

// ------------------------------------------------------------------------------- Properties

void Editor::propertiesPanel() {
	if (!ImGui::IsAnyItemActive()) {
		editSnapshot_ = false;
	}
	if (selected_.size() != 1) {
		if (selected_.size() > 1) {
			ImGui::Text("%zu components selected", selected_.size());
			if (theme::button("Rotate  (R)")) {
				rotateSelection();
			}
			ImGui::SameLine();
			if (theme::button("Delete  (Del)")) {
				deleteSelection();
			}
		} else if (selectedWire_ >= 0 && selectedWire_ < static_cast<int>(current().wires.size())) {
			const Wire& w = current().wires[static_cast<size_t>(selectedWire_)];
			Value v = pinValue(w.from.component, w.from.pin);
			ImGui::Text("Wire");
			ImGui::TextDisabled("Value: %s", v.binary().c_str());
			if (v.width > 1) {
				ImGui::TextDisabled("= %s = %s", v.hex().c_str(), v.decimal().c_str());
			}
			if (theme::button("Delete  (Del)")) {
				deleteSelection();
			}
		} else if (!editPath_.empty()) {
			chipPanel();
		} else {
			ImGui::TextDisabled("Nothing selected");
			ImGui::Spacing();
			ImGui::TextWrapped(
			    "Click a part in the toolbox, then click on the grid to place it. Drag from a pin "
			    "to another pin to wire them. Click switches to flip them.");
		}
		return;
	}

	Component* c = current().find(*selected_.begin());
	if (c == nullptr) {
		return;
	}
	const logic::KindInfo& kind = logic::info(c->kind);
	ImGui::Text("%s", c->kind == Kind::Chip ? c->props.chip.c_str() : std::string(kind.name).c_str());
	ImGui::TextDisabled("%s", std::string(kind.tooltip).c_str());
	if (isLocked(c->id)) {
		if (!c->label.empty()) {
			ImGui::Text("Label: %s", c->label.c_str());
		}
		ImGui::Spacing();
		ImGui::TextWrapped("Part of the lesson: it works (click it if it is a switch) but cannot be moved, "
		                   "changed or deleted.");
		return;
	}
	if (c->kind == Kind::Chip) {
		const logic::ChipDef* def = doc_.library.find(c->props.chip);
		if (def != nullptr && !def->description.empty()) {
			ImGui::TextWrapped("%s", def->description.c_str());
		}
		ImGui::BeginDisabled(def == nullptr);
		if (theme::button("Open chip")) {
			std::string name = c->props.chip;
			enterChip(name);
			ImGui::EndDisabled();
			return;
		}
		ImGui::EndDisabled();
		ImGui::SetItemTooltip("Edit its inside (or double-click it); the changes apply to every instance");
	}
	ImGui::Spacing();

	Component edited = *c;
	logic::Props& p = edited.props;
	unsigned flags = kind.props;
	bool activated = false;
	auto track = [&]() { activated = activated || ImGui::IsItemActivated(); };
	ImGui::PushItemWidth(-90.f);

	ImGui::InputText("Label", &edited.label);
	track();
	if (flags & logic::P_INPUTS) {
		ImGui::SliderInt("Inputs", &p.inputs, 2, 8);
		track();
	}
	if (flags & logic::P_WIDTH) {
		ImGui::SliderInt("Bits", &p.width, c->kind == Kind::Splitter || c->kind == Kind::Merger ? 2 : 1, 32);
		track();
	}
	if (flags & logic::P_SELECT) {
		ImGui::SliderInt("Select bits", &p.selectBits, 1, 5);
		track();
	}
	if (flags & logic::P_ADDRESS) {
		ImGui::SliderInt("Address bits", &p.addressBits, 1, 16);
		track();
	}
	if (flags & logic::P_DELAY) {
		ImGui::InputInt("Delay", &p.delay);
		track();
		ImGui::SetItemTooltip("Propagation delay in ticks");
	}
	if (flags & logic::P_PERIOD) {
		ImGui::InputInt("Period", &p.period, 2, 10);
		track();
		ImGui::SetItemTooltip("Ticks per full clock cycle");
	}
	if (flags & logic::P_VALUE) {
		ImGui::InputScalar("Value (hex)", ImGuiDataType_U32, &p.value, nullptr, nullptr, "%X",
		                   ImGuiInputTextFlags_CharsHexadecimal);
		track();
	}
	if (flags & logic::P_TEXT) {
		if (c->kind == Kind::Text) {
			ImGui::InputTextMultiline("Text", &p.text, {0.f, 110.f});
		} else {
			ImGui::InputText("Name", &p.text);
		}
		track();
	}
	if (flags & logic::P_COLOR) {
		ImU32 current = parseColor(p.color, IM_COL32(255, 70, 60, 255));
		float rgb[3] = {static_cast<float>(current & 255) / 255.f,
		                static_cast<float>((current >> 8) & 255) / 255.f,
		                static_cast<float>((current >> 16) & 255) / 255.f};
		if (ImGui::ColorEdit3("Colour", rgb, ImGuiColorEditFlags_NoInputs)) {
			p.color = hexColor(rgb);
		}
		track();
	}
	if (flags & logic::P_PARTS) {
		std::string parts;
		for (int w : logic::partWidths(p)) {
			parts += (parts.empty() ? "" : ",") + std::to_string(w);
		}
		if (ImGui::InputText("Parts", &parts, ImGuiInputTextFlags_EnterReturnsTrue)) {
			p.parts.clear();
			std::stringstream in(parts);
			std::string item;
			while (std::getline(in, item, ',')) {
				try {
					p.parts.push_back(std::stoi(item));
				} catch (...) {
				}
			}
		}
		track();
		ImGui::SetItemTooltip("Bit widths of the parts, low bits first, e.g. 4,4 (press Enter)");
	}
	ImGui::PopItemWidth();

	if (flags & logic::P_DATA) {
		// The tiny computer's 12-bit words can also be written (and read) as assembly
		bool program = p.width == logic::WORD_BITS;
		bool fresh = romTabFor_ != c->id;
		romTabFor_ = c->id;
		if (ImGui::BeginTabBar("rom")) {
			if (ImGui::BeginTabItem("Contents")) {
				if (romTextFor_ != c->id) {
					romTextFor_ = c->id;
					romText_.clear();
					for (size_t i = 0; i < p.data.size(); i++) {
						romText_ += std::format("{:X}{}", p.data[i], i % 8 == 7 ? "\n" : " ");
					}
				}
				ImGui::TextDisabled("Hex words, address 0 first");
				ImGui::InputTextMultiline("##rom", &romText_, ImVec2{-1.f, 140.f});
				if (ImGui::IsItemDeactivatedAfterEdit()) {
					p.data.clear();
					std::stringstream in(romText_);
					std::string word;
					while (in >> word) {
						try {
							p.data.push_back(static_cast<std::uint32_t>(std::stoul(word, nullptr, 16)));
						} catch (...) {
						}
					}
					p.source
					    .clear(); // the words were changed by hand: the assembly no longer says what they are
					activated = true;
					romTextFor_ = -1;
				}
				if (program) {
					// The words as instructions, up to the last one that is not 0
					size_t used = p.data.size();
					while (used > 0 && p.data[used - 1] == 0) {
						used--;
					}
					ImGui::TextDisabled("As instructions");
					ImGui::BeginChild("listing", ImVec2{-1.f, 120.f}, ImGuiChildFlags_Borders);
					ImGui::TextUnformatted(logic::listing(std::span(p.data).first(used)).c_str());
					ImGui::EndChild();
				}
				ImGui::EndTabItem();
			}
			if (ImGui::BeginTabItem("Assembly", nullptr,
			                        fresh && !p.source.empty() ? ImGuiTabItemFlags_SetSelected : 0)) {
				if (asmTextFor_ != c->id) {
					asmTextFor_ = c->id;
					asmText_ = p.source;
					asmErrors_.clear();
				}
				if (!program) {
					ImGui::TextWrapped(
					    "The assembler writes the tiny computer's 12-bit words: set Bits to 12.");
				}
				ImGui::InputTextMultiline("##asm", &asmText_, ImVec2{-1.f, 180.f},
				                          ImGuiInputTextFlags_AllowTabInput);
				ImGui::BeginDisabled(!program);
				if (theme::button("Assemble")) {
					logic::Assembly assembled = logic::assemble(asmText_, std::size_t{1} << p.addressBits);
					asmErrors_.clear();
					for (const logic::AssemblyError& e : assembled.errors) {
						asmErrors_.push_back(e.text());
					}
					if (assembled.ok()) {
						p.data = assembled.words;
						p.source = asmText_;
						activated = true;
						romTextFor_ = -1;
					}
				}
				ImGui::EndDisabled();
				ImGui::SetItemTooltip("Write the program into the ROM (Ctrl+Z takes it back)");
				ImGui::SameLine();
				if (ImGui::SmallButton("Instructions")) {
					ImGui::OpenPopup("instructions");
				}
				if (ImGui::BeginPopup("instructions")) {
					const auto set = logic::instructionSet();
					for (size_t i = 0; i < set.size(); i++) {
						const char* operand = set[i].operand == logic::Operand::Number    ? " n"
						                      : set[i].operand == logic::Operand::Address ? " a"
						                                                                  : "";
						ImGui::Text("%X  %-6s %s", static_cast<unsigned>(i),
						            std::format("{}{}", set[i].name, operand).c_str(),
						            std::string(set[i].what).c_str());
					}
					ImGui::Separator();
					ImGui::TextDisabled("loop:  a label    ; a comment    .byte 0x123  a raw word");
					ImGui::TextDisabled("Numbers: 12, 0x0C, 0b1100");
					ImGui::EndPopup();
				}
				for (const std::string& e : asmErrors_) {
					ImGui::TextColored(theme::vec(theme::DANGER), "%s", e.c_str());
				}
				if (asmErrors_.empty() && !p.source.empty() && asmText_ == p.source) {
					ImGui::TextColored(theme::vec(theme::GOOD), "The ROM holds this program");
				}
				ImGui::EndTabItem();
			}
			ImGui::EndTabBar();
		}
	}

	ImGui::Spacing();
	if (editPath_.empty() && c->kind != Kind::Text && c->kind != Kind::Tunnel) {
		if (theme::button("Show in timing diagram")) {
			addSignalOf(c->id);
		}
		ImGui::SetItemTooltip("Its signal over time, under the canvas (View > Timing diagram)");
	}
	if (theme::button("Rotate  (R)")) {
		rotateSelection();
		return;
	}
	ImGui::SameLine();
	if (theme::button("Delete  (Del)")) {
		deleteSelection();
		return;
	}

	// Live state of the simulation
	int prim = compiled_.prim(c->id);
	if (prim >= 0 && (c->kind == Kind::Ram || c->kind == Kind::Rom)) {
		const logic::Prim& state = sim_.prim(prim);
		ImGui::Spacing();
		ImGui::TextDisabled("Memory now");
		ImGui::BeginChild("memory", ImVec2{-1.f, 140.f}, ImGuiChildFlags_Borders);
		for (size_t i = 0; i < state.memory.size(); i += 4) {
			std::string row = std::format("{:04X}:", i);
			for (size_t k = i; k < std::min(i + 4, state.memory.size()); k++) {
				row += " " + state.memory[k].hex().substr(2);
			}
			ImGui::TextUnformatted(row.c_str());
		}
		ImGui::EndChild();
	}
	for (const logic::Diagnostic& d : compiled_.diagnostics) {
		if (d.component == c->id) {
			ImGui::TextColored(theme::vec(theme::DANGER), "%s", d.message.c_str());
		}
	}

	// Apply the edit: one undo step per widget interaction
	logic::sanitize(edited.kind, edited.props);
	bool differs = edited.label != c->label || !(edited.props == c->props);
	if (differs || activated) {
		if (differs && !editSnapshot_) {
			beginChange();
			editSnapshot_ = true;
			c = current().find(edited.id);
		}
		if (differs) {
			ComponentSpec before = specOf(*c);
			bool structural = !(edited.props == c->props);
			*c = edited;
			if (structural) {
				remapPins(c->id, before);
				changed();
			}
			modified_ = true;
		}
	}
}

void Editor::chipPanel() {
	const std::string here = editPath_.back();
	ImGui::Text("Chip %s", here.c_str());
	int uses = logic::countInstances(doc_, here);
	ImGui::TextDisabled("Used %d time%s", uses, uses == 1 ? "" : "s");
	ImGui::TextWrapped("Its input and output pins are the pins of the chip, top to bottom. Click the "
	                   "input pins to try it out. Changes apply to every instance.");
	ImGui::Spacing();
	ImGui::PushItemWidth(-90.f);

	if (ImGui::InputText("Name", &chipName_, ImGuiInputTextFlags_EnterReturnsTrue) && chipName_ != here) {
		renameCurrentChip(chipName_);
	}
	if (!ImGui::IsItemActive()) {
		chipName_ = editPath_.back();
	}
	ImGui::SetItemTooltip("Press Enter to rename the chip (the name must be new)");

	// Colour and description: one undo step per interaction
	auto edit = [&]() -> logic::ChipDef& {
		if (!editSnapshot_) {
			beginChange();
			editSnapshot_ = true;
		}
		return doc_.library.chips.find(editPath_.back())->second;
	};
	const logic::ChipDef& def = doc_.library.chips.find(editPath_.back())->second; // renamed above maybe
	ImU32 current = parseColor(def.color, IM_COL32(52, 70, 104, 255));
	float rgb[3] = {static_cast<float>(current & 255) / 255.f,
	                static_cast<float>((current >> 8) & 255) / 255.f,
	                static_cast<float>((current >> 16) & 255) / 255.f};
	if (ImGui::ColorEdit3("Colour", rgb, ImGuiColorEditFlags_NoInputs)) {
		edit().color = hexColor(rgb);
	}
	ImGui::TextDisabled("Description");
	std::string description = def.description;
	if (ImGui::InputTextMultiline("##description", &description, ImVec2{-1.f, 70.f})) {
		edit().description = description;
	}
	ImGui::PopItemWidth();

	ImGui::Spacing();
	std::string back =
	    std::format("Back to {}", editPath_.size() > 1 ? editPath_[editPath_.size() - 2] : "the circuit");
	if (theme::button(back.c_str())) {
		leaveTo(editPath_.size() - 1);
	}
}

} // namespace gui