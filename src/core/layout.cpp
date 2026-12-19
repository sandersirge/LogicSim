#include "core/layout.hpp"

#include "core/json_io.hpp"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <fstream>
#include <sstream>
#include <utility>

namespace logic {

namespace {

// The part of the window's width one panel may take, so the canvas keeps room
constexpr float MAX_SHARE = 0.38f;
// Dragged narrower than this part of the smallest width, a panel collapses
constexpr float COLLAPSE_SHARE = 0.6f;

constexpr std::pair<const char*, SidePanel> PANELS[] = {
    {"toolbox", SidePanel::Toolbox}, {"properties", SidePanel::Properties}, {"lesson", SidePanel::Lesson}};

} // namespace

PanelLimits limitsOf(SidePanel panel) {
	switch (panel) {
	case SidePanel::Toolbox:
		return {180.f, 480.f, 276.f};
	case SidePanel::Properties:
		return {230.f, 560.f, 290.f};
	case SidePanel::Lesson:
		break;
	}
	return {300.f, 680.f, 370.f};
}

float Layout::width(SidePanel panel) const {
	return panel == SidePanel::Toolbox ? toolbox : panel == SidePanel::Properties ? properties : lesson;
}

void Layout::setWidth(SidePanel panel, float width) {
	PanelLimits limits = limitsOf(panel);
	float& field = panel == SidePanel::Toolbox      ? toolbox
	               : panel == SidePanel::Properties ? properties
	                                                : lesson;
	field = std::round(std::clamp(width, limits.min, limits.max));
}

void Layout::setOpen(SidePanel panel, bool open) {
	(panel == SidePanel::Toolbox ? leftOpen : rightOpen) = open;
}

float shownWidth(const Layout& layout, SidePanel panel, float windowWidth) {
	return std::max(limitsOf(panel).min, std::min(layout.width(panel), std::floor(windowWidth * MAX_SHARE)));
}

Layout dragged(const Layout& before, SidePanel panel, float width) {
	Layout layout = before;
	bool open = width >= limitsOf(panel).min * COLLAPSE_SHARE;
	layout.setOpen(panel, open);
	if (open) {
		layout.setWidth(panel, width);
	}
	return layout;
}

std::string saveLayout(const Layout& layout) {
	nlohmann::json widths = nlohmann::json::object();
	for (const auto& [name, panel] : PANELS) {
		widths[name] = static_cast<int>(layout.width(panel));
	}
	nlohmann::json j = {{"format", "logicsim-layout"},
	                    {"version", 1},
	                    {"widths", widths},
	                    {"open", {{"left", layout.leftOpen}, {"right", layout.rightOpen}}}};
	return j.dump(1, '\t') + "\n";
}

Layout loadLayout(std::string_view text) {
	Layout layout;
	const nlohmann::json j = nlohmann::json::parse(text, nullptr, false);
	if (!j.is_object() || !j.contains("format") || j["format"] != "logicsim-layout") {
		return layout;
	}
	if (j.contains("widths") && j["widths"].is_object()) {
		for (const auto& [name, panel] : PANELS) {
			if (auto it = j["widths"].find(name); it != j["widths"].end() && it->is_number()) {
				layout.setWidth(panel, it->get<float>());
			}
		}
	}
	if (j.contains("open") && j["open"].is_object()) {
		const nlohmann::json& open = j["open"];
		if (auto it = open.find("left"); it != open.end() && it->is_boolean()) {
			layout.leftOpen = it->get<bool>();
		}
		if (auto it = open.find("right"); it != open.end() && it->is_boolean()) {
			layout.rightOpen = it->get<bool>();
		}
	}
	return layout;
}

Layout loadLayoutFile(const std::filesystem::path& path) {
	std::ifstream file(path, std::ios::binary);
	std::stringstream buffer;
	buffer << file.rdbuf();
	return loadLayout(buffer.str());
}

bool saveLayoutFile(const std::filesystem::path& path, const Layout& layout) {
	std::error_code ec;
	std::filesystem::create_directories(path.parent_path(), ec);
	std::string error;
	return saveFile(path, saveLayout(layout), error);
}

} // namespace logic
