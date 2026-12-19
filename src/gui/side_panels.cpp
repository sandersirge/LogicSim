#include "gui/side_panels.hpp"

#include "gui/draw.hpp"
#include "gui/theme.hpp"

#include <imgui.h>

#include <cmath>

namespace gui {

namespace {

constexpr ImGuiWindowFlags FLAGS = ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_NoMove |
                                   ImGuiWindowFlags_NoBringToFrontOnFocus | ImGuiWindowFlags_NoSavedSettings |
                                   ImGuiWindowFlags_NoBackground;

void place(float x, float y, float w, float h) {
	ImGui::SetNextWindowPos({x, y});
	ImGui::SetNextWindowSize({w, h});
}

} // namespace

logic::SidePanel SidePanels::panelAt(PanelSide side) const {
	if (side == PanelSide::Left) {
		return logic::SidePanel::Toolbox;
	}
	return lesson_ ? logic::SidePanel::Lesson : logic::SidePanel::Properties;
}

void SidePanels::useFile(const std::filesystem::path& file) {
	file_ = file;
	layout_ = logic::loadLayoutFile(file);
}

void SidePanels::save() {
	if (!file_.empty()) {
		(void)logic::saveLayoutFile(file_, layout_); // else it lasts until the app is closed
	}
}

void SidePanels::toggle(PanelSide side) {
	setOpen(side, !open(side));
}

void SidePanels::setOpen(PanelSide side, bool open) {
	if (this->open(side) != open) {
		layout_.setOpen(panelAt(side), open);
		save();
	}
}

void SidePanels::update(float windowWidth, bool lesson) {
	// Another window size moves the panels at once; a lesson's wider panel eases in
	bool jump = !placed_ || windowWidth != windowWidth_ || before_.has_value();
	windowWidth_ = windowWidth;
	lesson_ = lesson;
	float left = logic::shownWidth(layout_, panelAt(PanelSide::Left), windowWidth);
	float right = logic::shownWidth(layout_, panelAt(PanelSide::Right), windowWidth);
	leftWidth_ = jump ? left : theme::approach(leftWidth_, left);
	rightWidth_ = jump ? right : theme::approach(rightWidth_, right);
	float leftTarget = layout_.leftOpen ? 1.f : 0.f, rightTarget = layout_.rightOpen ? 1.f : 0.f;
	leftShown_ = placed_ ? theme::approach(leftShown_, leftTarget) : leftTarget;
	rightShown_ = placed_ ? theme::approach(rightShown_, rightTarget) : rightTarget;
	placed_ = true;
}

void SidePanels::drawEdge(PanelSide side, float y, float height) {
	const bool left = side == PanelSide::Left;
	const float edge = left ? canvasLeft() : canvasRight();
	const logic::SidePanel panel = panelAt(side);
	const ImVec2 padding = ImGui::GetStyle().WindowPadding;
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, {0.f, 0.f});
	ImGui::PushStyleVar(ImGuiStyleVar_WindowMinSize, {1.f, 1.f});

	place(edge - 5.f, y, 10.f, height);
	ImGui::Begin(left ? "##left edge" : "##right edge", nullptr, FLAGS);
	ImGui::InvisibleButton("edge", {10.f, height});
	bool active = ImGui::IsItemActive(), hovered = ImGui::IsItemHovered();
	if (ImGui::IsItemActivated()) {
		before_ = layout_;
	}
	if (hovered || active) {
		ImGui::SetMouseCursor(ImGuiMouseCursor_ResizeEW);
	}
	if (hovered && ImGui::IsMouseDoubleClicked(ImGuiMouseButton_Left)) {
		layout_ = logic::dragged(layout_, panel, logic::limitsOf(panel).initial);
		save();
	} else if (active && before_ && ImGui::IsMouseDragging(ImGuiMouseButton_Left, 3.f)) {
		float mouse = ImGui::GetIO().MousePos.x;
		layout_ = logic::dragged(*before_, panel, left ? mouse : windowWidth_ - mouse);
	}
	if (ImGui::IsItemDeactivated()) {
		before_.reset();
		save();
	}
	float glow = theme::ease(ImGui::GetID("glow"), active ? 1.f : hovered ? 0.8f : 0.f);
	ImDrawList* list = ImGui::GetWindowDrawList();
	list->AddRectFilled({edge - (left ? 1.f : 0.f), y}, {edge + (left ? 0.f : 1.f), y + height}, theme::LINE);
	list->AddRectFilled({edge - 1.f, y}, {edge + 1.f, y + height}, withAlpha(theme::ACCENT, glow));
	ImGui::End();

	const float tabHeight = 52.f;
	float width = 18.f;
	float top = std::floor(y + (height - tabHeight) / 2);
	place(left ? edge : edge - width, top, width, tabHeight);
	ImGui::Begin(left ? "##left tab" : "##right tab", nullptr, FLAGS);
	if (ImGui::InvisibleButton("tab", {width, tabHeight})) {
		toggle(side);
	}
	bool open = layout_.open(panel);
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, padding);
	ImGui::SetItemTooltip("%s the %s  (%s)", open ? "Collapse" : "Show", left ? "toolbox" : "properties",
	                      left ? "T" : "P");
	ImGui::PopStyleVar();
	float hot = theme::ease(ImGui::GetID("hot"), ImGui::IsItemHovered() ? 1.f : 0.f);
	float turn = theme::ease(ImGui::GetID("turn"), open == left ? 1.f : 0.f);
	ImVec2 a = ImGui::GetItemRectMin(), b = ImGui::GetItemRectMax();
	list = ImGui::GetWindowDrawList();
	ImDrawFlags corners = left ? ImDrawFlags_RoundCornersRight : ImDrawFlags_RoundCornersLeft;
	list->AddRectFilled(a, b, theme::mix(theme::RAISED, theme::BUTTON_HOVER, hot), 8.f, corners);
	list->AddRect(a, b, theme::LINE, 8.f, corners);
	theme::drawChevrons(list, {(a.x + b.x) / 2, (a.y + b.y) / 2}, turn,
	                    theme::mix(theme::MUTED, theme::TEXT, hot));
	ImGui::End();
	ImGui::PopStyleVar(2);
}

} // namespace gui
