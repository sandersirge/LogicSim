#include "gui/tour.hpp"

#include <algorithm>
#include <cmath>
#include <iterator>

namespace gui {

namespace {

enum class Wait { None, Switch, Led, Wire, Lit, Pause };

// Where the callout goes, relative to the part it is about
enum class Side { Center, Right, Left, Below, Above, CanvasTop };

struct Step {
	const char* anchor; // "" = no part: the callout is in the middle of the window
	Side side;
	const char* title;
	const char* text;
	Wait wait;
};

const Step STEPS[] = {
    {"", Side::Center, "Welcome to LogicSim",
     "Here you build digital circuits from gates, switches and lights, and watch the signals travel "
     "through them.\n\nThis tour shows the window in a minute: you will place a switch and an LED, "
     "wire them and switch the light on.",
     Wait::None},
    {"switch", Side::Right, "Place a switch",
     "The parts are in the toolbox on the left. Click Switch, then click on the grid to put one "
     "down.",
     Wait::Switch},
    {"led", Side::Right, "Place an LED",
     "Now an LED the same way: click LED, then click on the grid a little to the right of the "
     "switch.",
     Wait::Led},
    {"canvas", Side::CanvasTop, "Wire them",
     "Press on the small dot on the right edge of the switch (its output pin), drag to the dot on "
     "the left edge of the LED and let go.",
     Wait::Wire},
    {"canvas", Side::CanvasTop, "Flip the switch",
     "Click the switch. The wire turns bright green, which means 1, and the LED lights up. Dark "
     "green means 0, and blue means unknown (X): nothing drives that wire yet.",
     Wait::Lit},
    {"run", Side::Below, "Run and pause",
     "The simulation runs all the time. Press Space (or this button) to pause it; Step tick then "
     "moves time on by one tick, and the slider sets how fast time goes.",
     Wait::Pause},
    {"properties", Side::Left, "Properties",
     "Select a part to change it here: the number of inputs, bits, delay, colour, label and more. "
     "Problems in the circuit are listed here too.",
     Wait::None},
    {"status", Side::Above, "The status bar",
     "Hover over a pin to see the value on it down here, in binary, hexadecimal and decimal.", Wait::None},
    {"learn", Side::Below, "Learn digital logic",
     "New to logic gates? The course starts with a single switch and builds up step by step to "
     "adders, memory and a tiny computer, with checks and hints. F1 opens it any time.",
     Wait::None},
};

constexpr int STEP_COUNT = static_cast<int>(std::size(STEPS));
constexpr float CALLOUT_WIDTH = 340.f;

bool satisfied(Wait wait, const TourState& before, const TourState& now) {
	switch (wait) {
	case Wait::Switch:
		return now.switches > before.switches;
	case Wait::Led:
		return now.leds > before.leds;
	case Wait::Wire:
		return now.wires > before.wires;
	case Wait::Lit:
		return now.ledLit && !before.ledLit;
	case Wait::Pause:
		return now.running != before.running;
	case Wait::None:
		break;
	}
	return false;
}

} // namespace

int Tour::count() const {
	return STEP_COUNT;
}

void Tour::start(int step) {
	active_ = true;
	enter(std::clamp(step, 0, STEP_COUNT - 1));
}

void Tour::enter(int step) {
	step_ = step;
	haveBaseline_ = false;
}

void Tour::next() {
	if (step_ + 1 >= STEP_COUNT) {
		active_ = false;
	} else {
		enter(step_ + 1);
	}
}

void Tour::back() {
	if (step_ > 0) {
		enter(step_ - 1);
	}
}

bool Tour::update(const TourState& state) {
	if (!active_ || STEPS[step_].wait == Wait::None) {
		return false;
	}
	if (!haveBaseline_) {
		baseline_ = state;
		haveBaseline_ = true;
		return false;
	}
	if (satisfied(STEPS[step_].wait, baseline_, state)) {
		next();
		return true;
	}
	return false;
}

Tour::Result Tour::draw(const std::map<std::string, Box>& anchors) {
	if (!active_) {
		return Result::None;
	}
	Result result = Result::None;
	const Step& step = STEPS[step_];
	time_ += ImGui::GetIO().DeltaTime;
	ImVec2 screen = ImGui::GetMainViewport()->Size;

	Box box;
	if (auto it = anchors.find(step.anchor); it != anchors.end()) {
		box = it->second;
	}
	Side side = box.empty() ? Side::Center : step.side;

	// The part the step is about glows
	if (!box.empty()) {
		float pulse = 0.55f + 0.45f * std::sin(time_ * 4.f);
		ImDrawList* list = ImGui::GetForegroundDrawList();
		ImVec2 a{box.min.x - 4.f, box.min.y - 4.f}, b{box.max.x + 4.f, box.max.y + 4.f};
		list->AddRect(a, b, IM_COL32(120, 165, 255, static_cast<int>(90 * pulse)), 8.f, 0, 9.f);
		list->AddRect(a, b, IM_COL32(150, 190, 255, static_cast<int>(255 * pulse)), 8.f, 0, 2.5f);
	}

	// The callout next to it
	ImVec2 pos, pivot;
	switch (side) {
	case Side::Center:
		pos = {screen.x / 2, screen.y / 2};
		pivot = {0.5f, 0.5f};
		break;
	case Side::Right: {
		// A button in a panel: beside the panel, so the panel's other buttons stay in sight
		float right = box.max.x;
		if (auto panel = anchors.find("toolbox");
		    panel != anchors.end() && box.min.x >= panel->second.min.x && box.max.x <= panel->second.max.x) {
			right = panel->second.max.x;
		}
		pos = {right + 16.f, box.min.y - 8.f};
		pivot = {0.f, 0.f};
		break;
	}
	case Side::Left:
		pos = {box.min.x - 16.f, box.min.y + 40.f};
		pivot = {1.f, 0.f};
		break;
	case Side::Below: {
		// Not over the toolbox: it is needed in the next steps
		float left = box.min.x;
		if (auto panel = anchors.find("toolbox"); panel != anchors.end()) {
			left = std::max(left, panel->second.max.x + 16.f);
		}
		pos = {std::min(left, screen.x - CALLOUT_WIDTH - 20.f), box.max.y + 14.f};
		pivot = {0.f, 0.f};
		break;
	}
	case Side::Above:
		pos = {box.min.x + 40.f, box.min.y - 14.f};
		pivot = {0.f, 1.f};
		break;
	case Side::CanvasTop:
		pos = {(box.min.x + box.max.x) / 2, box.min.y + 20.f};
		pivot = {0.5f, 0.f};
		break;
	}
	ImGui::SetNextWindowPos(pos, ImGuiCond_Always, pivot);
	ImGui::SetNextWindowSize({CALLOUT_WIDTH, 0.f});
	ImGui::PushStyleColor(ImGuiCol_WindowBg, ImVec4{0.14f, 0.16f, 0.22f, 0.98f});
	ImGui::PushStyleColor(ImGuiCol_Border, ImVec4{0.47f, 0.64f, 1.f, 1.f});
	ImGui::PushStyleVar(ImGuiStyleVar_WindowBorderSize, 2.f);
	ImGui::PushStyleVar(ImGuiStyleVar_WindowRounding, 8.f);
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, {16.f, 12.f});
	ImGuiWindowFlags flags = ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoMove |
	                         ImGuiWindowFlags_NoResize | ImGuiWindowFlags_NoSavedSettings |
	                         ImGuiWindowFlags_NoCollapse | ImGuiWindowFlags_AlwaysAutoResize |
	                         ImGuiWindowFlags_NoFocusOnAppearing;
	ImGui::Begin("##tour", nullptr, flags);
	ImGui::TextDisabled("TOUR  %d / %d", step_ + 1, STEP_COUNT);
	ImGui::SetWindowFontScale(1.15f);
	ImGui::TextColored(ImVec4{0.62f, 0.75f, 1.f, 1.f}, "%s", step.title);
	ImGui::SetWindowFontScale(1.f);
	ImGui::TextWrapped("%s", step.text);
	if (step.wait != Wait::None) {
		ImGui::TextDisabled("Do it, and the tour goes on by itself.");
	}
	ImGui::Spacing();

	bool first = step_ == 0, last = step_ == STEP_COUNT - 1;
	if (!first && ImGui::Button("Back")) {
		back();
	}
	if (!first) {
		ImGui::SameLine();
	}
	const char* nextLabel = first                     ? "Show me around"
	                        : last                    ? "Done"
	                        : step.wait != Wait::None ? "Skip this step"
	                                                  : "Next";
	ImGui::PushStyleColor(ImGuiCol_Button, ImVec4{0.27f, 0.36f, 0.58f, 1.f});
	if (ImGui::Button(nextLabel)) {
		if (last) {
			active_ = false;
			result = Result::Finished;
		} else {
			next();
		}
	}
	ImGui::PopStyleColor();
	if (last) {
		ImGui::SameLine();
		ImGui::PushStyleColor(ImGuiCol_Button, ImVec4{0.20f, 0.45f, 0.28f, 1.f});
		if (ImGui::Button("Open the course")) {
			active_ = false;
			result = Result::OpenCourse;
		}
		ImGui::PopStyleColor();
	} else {
		ImGui::SameLine();
		const char* skip = first ? "No, thanks" : "End the tour";
		ImGui::SetCursorPosX(ImGui::GetCursorPosX() +
		                     std::max(0.f, ImGui::GetContentRegionAvail().x - ImGui::CalcTextSize(skip).x -
		                                       2 * ImGui::GetStyle().FramePadding.x));
		if (ImGui::Button(skip)) {
			active_ = false;
			result = Result::Finished;
		}
		ImGui::SetItemTooltip("Help > Tour shows it again");
	}
	ImGui::End();
	ImGui::PopStyleVar(3);
	ImGui::PopStyleColor(2);
	return result;
}

} // namespace gui
