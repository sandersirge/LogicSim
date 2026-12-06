#pragma once

// A short guided tour of the window for the first start (and Help > Tour): a callout next to the
// part of the window each step is about, which glows. Some steps wait for the user to do the
// thing (place a switch, wire it, click it) and go on by themselves.
#include <imgui.h>

#include <map>
#include <string>

namespace gui {

// A rectangle on the screen
struct Box {
	ImVec2 min{0.f, 0.f};
	ImVec2 max{0.f, 0.f};
	bool empty() const { return max.x <= min.x || max.y <= min.y; }
};

// What the tour can see of the editor, to know when a step is done
struct TourState {
	int switches = 0;
	int leds = 0;
	int wires = 0;
	bool ledLit = false; // some LED shows 1
	bool running = true;
};

class Tour {
public:
	enum class Result { None, Finished, OpenCourse };

	void start(int step = 0);
	void stop() { active_ = false; }
	bool active() const { return active_; }
	int step() const { return step_; }
	int count() const;
	void next();
	void back();

	// Goes on by itself when the current step waits for something that has happened since the step
	// began. Returns true when it moved.
	bool update(const TourState& state);
	// Draws the callout and the glow; anchors are the window's parts by name ("toolbox", "canvas",
	// "toolbar", "properties", "status", "run", "learn", "switch", "led")
	Result draw(const std::map<std::string, Box>& anchors);

private:
	void enter(int step);

	bool active_ = false;
	int step_ = 0;
	TourState baseline_; // the state when the step began
	bool haveBaseline_ = false;
	float time_ = 0.f; // for the glow's pulse
};

} // namespace gui
