#pragma once

// The side panels of the window: how wide they are and whether they are open. Dragging a panel's
// edge changes its width, dragging it far in collapses it. Saved as layout.json in the settings
// folder; the web version keeps the same format (web/src/app/panels/layout.ts):
// {"format": "logicsim-layout", "version": 1,
//  "widths": {"toolbox": 276, "properties": 290, "lesson": 370}, "open": {"left": true, "right": true}}
#include <filesystem>
#include <string>
#include <string_view>

namespace logic {

// What a width belongs to: the right panel is wider while a lesson is open, with its own width
enum class SidePanel { Toolbox, Properties, Lesson };

struct PanelLimits {
	float min, max, initial;
};
PanelLimits limitsOf(SidePanel panel);

struct Layout {
	float toolbox = 276.f, properties = 290.f, lesson = 370.f;
	bool leftOpen = true, rightOpen = true;

	float width(SidePanel panel) const;
	void setWidth(SidePanel panel, float width); // clamped to the limits
	bool open(SidePanel panel) const { return panel == SidePanel::Toolbox ? leftOpen : rightOpen; }
	void setOpen(SidePanel panel, bool open);
	bool operator==(const Layout&) const = default;
};

// The width drawn in a window this wide: the set one, or less when the window is narrow
float shownWidth(const Layout& layout, SidePanel panel, float windowWidth);
// The layout after dragging a panel's edge until the panel would be `width` wide. `before` is the
// layout when the drag began: a panel that collapses keeps its width from then.
Layout dragged(const Layout& before, SidePanel panel, float width);

std::string saveLayout(const Layout& layout);
// A missing or broken file gives the usual layout; widths out of range are clamped
Layout loadLayout(std::string_view text);
Layout loadLayoutFile(const std::filesystem::path& path);
bool saveLayoutFile(const std::filesystem::path& path, const Layout& layout);

} // namespace logic
