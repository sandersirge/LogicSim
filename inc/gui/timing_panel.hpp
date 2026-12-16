#pragma once

// View > Timing diagram: a panel under the canvas with the chosen signals over time. One-bit
// signals are high/low lines (unknown shaded, a one-tick glitch still a visible spike), buses are
// boxes with their value in hex. It follows the simulation while it runs; the wheel zooms, a drag
// with the right or middle button scrolls, clicks set two marks to measure the time between them.
#include "gui/editor.hpp"

#include <imgui.h>

#include <optional>
#include <string>

namespace gui {

class TimingPanel {
public:
	static constexpr float HEIGHT = 240.f;

	bool open = false;

	void draw(Editor& editor, ImVec2 pos, ImVec2 size, ImGuiWindowFlags flags);

private:
	void toolbar(Editor& editor);
	void names(Editor& editor, float rowHeight);
	void waves(Editor& editor, ImVec2 origin, ImVec2 size, float rowHeight);

	double ticksPerPixel_ = 0.25; // zoom
	double end_ = 0.0;            // the tick at the right edge (when not following)
	bool follow_ = true;          // the right edge stays at the simulation's time
	std::optional<logic::Tick> markA_, markB_;
	int renaming_ = -1;
	std::string renameText_;
	std::string copied_;
};

} // namespace gui
