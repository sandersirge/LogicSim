#pragma once

// The side panels of the window: where they are while they slide, resize and follow the mouse. The
// edge of a panel is dragged to resize it (far in: it collapses) or double-clicked for the usual
// width; the tab on it with double arrow heads collapses the panel and brings it back.
#include "core/layout.hpp"

#include <filesystem>
#include <optional>

namespace gui {

enum class PanelSide { Left, Right };

class SidePanels {
public:
	// Reads the layout from the file and keeps it there from now on
	void useFile(const std::filesystem::path& file);
	// Every frame, before the panels are drawn
	void update(float windowWidth, bool lesson);
	// Draws the edge and the tab of a panel, over the canvas
	void drawEdge(PanelSide side, float y, float height);

	void toggle(PanelSide side);
	void setOpen(PanelSide side, bool open);
	bool open(PanelSide side) const { return layout_.open(panelAt(side)); }
	const logic::Layout& layout() const { return layout_; }

	// Width of a panel (whether or not it is in sight), and how much of it is in sight: 0..1
	float width(PanelSide side) const { return side == PanelSide::Left ? leftWidth_ : rightWidth_; }
	float shown(PanelSide side) const { return side == PanelSide::Left ? leftShown_ : rightShown_; }
	// Where the canvas starts and ends between the panels
	float canvasLeft() const { return leftShown_ * leftWidth_; }
	float canvasRight() const { return windowWidth_ - rightShown_ * rightWidth_; }

private:
	logic::SidePanel panelAt(PanelSide side) const;
	void save();

	logic::Layout layout_;
	std::optional<logic::Layout> before_; // when the drag of an edge began
	std::filesystem::path file_;          // empty: not saved
	bool lesson_ = false;
	bool placed_ = false; // the first frame starts where the layout says, without sliding
	float windowWidth_ = 0.f;
	float leftWidth_ = 0.f, rightWidth_ = 0.f;
	float leftShown_ = 1.f, rightShown_ = 1.f;
};

} // namespace gui
