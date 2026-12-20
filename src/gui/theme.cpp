#include "gui/theme.hpp"

#include "gui/draw.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <initializer_list>
#include <numbers>
#include <string>
#include <unordered_map>
#include <vector>

namespace gui::theme {

namespace {

constexpr float TIME_CONSTANT = 0.07f; // seconds; a change looks finished after about 0.25 s

bool animated = true;
std::unordered_map<ImGuiID, float> eased;

struct Palette {
	ImU32 base, hover;
};

bool light = false;

struct Shade {
	ImU32* color; // has the dark theme's when the program starts
	ImU32 light;
};
// The same as in web/src/styles.scss and web/src/app/canvas/painter.ts
const Shade SHADES[] = {
    {&BG, rgb(0xf3f5fa)},
    {&PANEL, rgb(0xffffff)},
    {&RAISED, rgb(0xeef1f8)},
    {&FIELD, rgb(0xe9edf6)},
    {&LINE, rgb(0xccd5e7)},
    {&TEXT, rgb(0x1b2335)},
    {&MUTED, rgb(0x56617d)},
    {&BUTTON, rgb(0xe0e6f3)},
    {&BUTTON_HOVER, rgb(0xcdd8ee)},
    {&ACCENT, rgb(0x2563d9)},
    {&ACCENT_DIM, rgb(0xb9d0fb)},
    {&ACCENT_HOVER, rgb(0xa0bff8)},
    {&GO, rgb(0xaee3c3)},
    {&GO_HOVER, rgb(0x90d6ac)},
    {&GOOD, rgb(0x137a3f)},
    {&PROGRESS, rgb(0x2fa866)},
    {&WARNING, rgb(0x995a00)},
    {&DANGER, rgb(0xcb2b42)},
    {&SELECT, rgb(0x0088c4)},
    {&GATES, rgb(0x2f6cd6)},
    {&IO, rgb(0xbe6e00)},
    {&WIRING, rgb(0x586c96)},
    {&PLEXERS, rgb(0x7a4ed8)},
    {&FLIP_FLOPS, rgb(0xcc3682)},
    {&MEMORY, rgb(0xce5028)},
    {&ARITHMETIC, rgb(0x52921a)},
    {&CHIPS, rgb(0x4c60de)},
    {&ON_ACCENT, IM_COL32(27, 35, 53, 255)},
    {&colors::CANVAS, IM_COL32(243, 245, 250, 255)},
    {&colors::GRID_DOT, IM_COL32(190, 199, 219, 255)},
    {&colors::BODY, IM_COL32(255, 255, 255, 255)},
    {&colors::OUTLINE, IM_COL32(93, 106, 138, 255)},
    {&colors::TEXT, IM_COL32(27, 35, 53, 255)},
    {&colors::MUTED, IM_COL32(86, 97, 125, 255)},
    {&colors::SELECTED, IM_COL32(0, 136, 196, 255)},
    {&colors::ERROR, IM_COL32(212, 36, 58, 255)},
    {&colors::ZERO, IM_COL32(44, 92, 70, 255)},
    {&colors::ZERO_TEXT, IM_COL32(44, 92, 70, 255)},
    {&colors::ONE, IM_COL32(0, 160, 72, 255)},
    {&colors::UNKNOWN, IM_COL32(72, 96, 240, 255)},
    {&colors::PARTLY, IM_COL32(160, 112, 0, 255)},
    {&colors::FLOATING, IM_COL32(134, 142, 164, 255)},
    {&colors::WARNING, IM_COL32(232, 128, 0, 255)},
    {&colors::DISPLAY, IM_COL32(20, 24, 34, 255)},
    {&colors::LABEL, IM_COL32(255, 255, 255, 255)},
    {&colors::SPOTLIGHT, IM_COL32(70, 130, 240, 255)},
    {&colors::LED_DEFAULT, IM_COL32(255, 70, 60, 255)},
    {&colors::LIT, IM_COL32(16, 26, 52, 255)},
    {&colors::WELL, IM_COL32(222, 228, 240, 255)},
    {&colors::ON_VALUE, IM_COL32(255, 255, 255, 255)},
};

Palette palette(Style style) {
	switch (style) {
	case Style::Primary:
		return {ACCENT_DIM, ACCENT_HOVER};
	case Style::Go:
		return {GO, GO_HOVER};
	case Style::Danger:
		return {BUTTON, mix(DANGER, BG, 0.35f)};
	case Style::Plain:
		break;
	}
	return {BUTTON, BUTTON_HOVER};
}

} // namespace

ImVec4 vec(ImU32 color) {
	return ImGui::ColorConvertU32ToFloat4(color);
}

ImU32 mix(ImU32 a, ImU32 b, float t) {
	ImU32 result = 0;
	for (int shift : {IM_COL32_R_SHIFT, IM_COL32_G_SHIFT, IM_COL32_B_SHIFT, IM_COL32_A_SHIFT}) {
		float from = static_cast<float>((a >> shift) & 255), to = static_cast<float>((b >> shift) & 255);
		result |= static_cast<ImU32>(std::lround(from + (to - from) * std::clamp(t, 0.f, 1.f))) << shift;
	}
	return result;
}

void setLight(bool on) {
	static const std::vector<ImU32> dark = [] {
		std::vector<ImU32> all;
		for (const Shade& shade : SHADES) {
			all.push_back(*shade.color);
		}
		return all;
	}();
	light = on;
	for (size_t i = 0; i < dark.size(); i++) {
		*SHADES[i].color = on ? SHADES[i].light : dark[i];
	}
}

void apply() {
	ImGuiStyle& style = ImGui::GetStyle();
	if (light) {
		ImGui::StyleColorsLight(&style);
	} else {
		ImGui::StyleColorsDark(&style);
	}
	style.WindowPadding = {12.f, 10.f};
	style.FramePadding = {9.f, 5.f};
	style.ItemSpacing = {8.f, 7.f};
	style.ScrollbarSize = 11.f;
	style.ScrollbarRounding = 6.f;
	style.WindowRounding = 0.f;
	style.ChildRounding = RADIUS;
	style.FrameRounding = RADIUS;
	style.PopupRounding = 10.f;
	style.GrabRounding = RADIUS;
	style.TabRounding = 5.f;
	style.WindowBorderSize = 0.f;
	style.SeparatorTextBorderSize = 1.f;
	auto set = [&](ImGuiCol index, ImU32 color) { style.Colors[index] = vec(color); };
	set(ImGuiCol_Text, TEXT);
	set(ImGuiCol_TextDisabled, MUTED);
	set(ImGuiCol_WindowBg, PANEL);
	set(ImGuiCol_PopupBg, RAISED);
	set(ImGuiCol_Border, LINE);
	set(ImGuiCol_Separator, LINE);
	set(ImGuiCol_MenuBarBg, PANEL);
	set(ImGuiCol_TitleBg, RAISED);
	set(ImGuiCol_TitleBgActive, RAISED);
	set(ImGuiCol_FrameBg, FIELD);
	set(ImGuiCol_FrameBgHovered, BUTTON);
	set(ImGuiCol_FrameBgActive, BUTTON);
	set(ImGuiCol_Button, BUTTON);
	set(ImGuiCol_ButtonHovered, BUTTON_HOVER);
	set(ImGuiCol_ButtonActive, ACCENT_DIM);
	set(ImGuiCol_Header, ACCENT_DIM);
	set(ImGuiCol_HeaderHovered, ACCENT_DIM);
	set(ImGuiCol_HeaderActive, ACCENT_HOVER);
	set(ImGuiCol_CheckMark, ACCENT);
	set(ImGuiCol_SliderGrab, ACCENT);
	set(ImGuiCol_SliderGrabActive, TEXT);
	set(ImGuiCol_Tab, PANEL);
	set(ImGuiCol_TabHovered, BUTTON_HOVER);
	set(ImGuiCol_TabSelected, ACCENT_DIM);
	set(ImGuiCol_TabSelectedOverline, ACCENT);
	set(ImGuiCol_TableHeaderBg, RAISED);
	set(ImGuiCol_TableBorderStrong, LINE);
	set(ImGuiCol_TableBorderLight, LINE);
	set(ImGuiCol_PlotHistogram, PROGRESS);
	set(ImGuiCol_ScrollbarGrab, BUTTON_HOVER);
	set(ImGuiCol_ScrollbarGrabHovered, ACCENT_DIM);
	set(ImGuiCol_ScrollbarGrabActive, ACCENT_HOVER);
	style.Colors[ImGuiCol_ScrollbarBg] = {0.f, 0.f, 0.f, 0.f};
	style.Colors[ImGuiCol_ModalWindowDimBg] = {0.f, 0.f, 0.f, 0.5f};
}

void setAnimated(bool on) {
	animated = on;
}

bool isAnimated() {
	return animated;
}

float approach(float value, float target) {
	if (!animated) {
		return target;
	}
	float dt = std::min(ImGui::GetIO().DeltaTime, 0.05f); // a long frame does not jump
	float next = value + (target - value) * (1.f - std::exp(-dt / TIME_CONSTANT));
	return std::abs(target - next) < 0.002f ? target : next;
}

float ease(ImGuiID id, float target) {
	auto [it, added] = eased.try_emplace(id, target);
	if (!added) {
		it->second = approach(it->second, target);
	}
	return it->second;
}

void drawIcon(ImDrawList* list, Icon icon, ImVec2 at, ImU32 color) {
	auto p = [&](float x, float y) { return ImVec2{at.x + x, at.y + y}; };
	auto line = [&](std::initializer_list<ImVec2> points) {
		for (const ImVec2& point : points) {
			list->PathLineTo(p(point.x, point.y));
		}
		list->PathStroke(color, 0, 1.6f);
	};
	constexpr float PI = std::numbers::pi_v<float>;
	switch (icon) {
	case Icon::None:
		break;
	case Icon::Play:
		list->AddTriangleFilled(p(4.5f, 2.8f), p(13.2f, 8.f), p(4.5f, 13.2f), color);
		break;
	case Icon::Pause:
		list->AddRectFilled(p(4.f, 3.f), p(6.6f, 13.f), color, 1.f);
		list->AddRectFilled(p(9.4f, 3.f), p(12.f, 13.f), color, 1.f);
		break;
	case Icon::StepTick:
		list->AddTriangleFilled(p(3.f, 3.f), p(10.3f, 8.f), p(3.f, 13.f), color);
		list->AddRectFilled(p(11.2f, 3.f), p(13.f, 13.f), color, 1.f);
		break;
	case Icon::StepEvent:
		// A bolt, as two triangles that overlap in the middle
		list->AddTriangleFilled(p(9.6f, 1.6f), p(3.4f, 9.2f), p(8.6f, 9.2f), color);
		list->AddTriangleFilled(p(6.4f, 14.4f), p(12.6f, 6.8f), p(7.4f, 6.8f), color);
		break;
	case Icon::Reset:
		list->PathArcTo(p(8.f, 8.3f), 4.9f, -0.75f * PI, 0.95f * PI, 24);
		list->PathStroke(color, 0, 1.6f);
		line({{3.6f, 1.9f}, {4.3f, 5.1f}, {7.5f, 4.6f}});
		break;
	case Icon::Fit:
		line({{2.5f, 6.f}, {2.5f, 2.5f}, {6.f, 2.5f}});
		line({{10.f, 2.5f}, {13.5f, 2.5f}, {13.5f, 6.f}});
		line({{13.5f, 10.f}, {13.5f, 13.5f}, {10.f, 13.5f}});
		line({{6.f, 13.5f}, {2.5f, 13.5f}, {2.5f, 10.f}});
		break;
	case Icon::Learn:
		line({{1.5f, 6.f}, {8.f, 3.f}, {14.5f, 6.f}, {8.f, 9.f}, {1.5f, 6.f}});
		line({{4.f, 7.4f}, {4.f, 10.9f}, {6.5f, 12.2f}, {9.5f, 12.2f}, {12.f, 10.9f}, {12.f, 7.4f}});
		break;
	case Icon::Search:
		list->AddCircle(p(7.f, 7.f), 4.3f, color, 0, 1.6f);
		line({{10.2f, 10.2f}, {13.5f, 13.5f}});
		break;
	}
}

void drawChevrons(ImDrawList* list, ImVec2 center, float turn, ImU32 color) {
	float angle = turn * std::numbers::pi_v<float>;
	float c = std::cos(angle), s = std::sin(angle);
	for (float x : {-4.2f, 0.6f}) {
		std::array<ImVec2, 3> points;
		size_t i = 0;
		for (ImVec2 q : {ImVec2{x, -4.f}, ImVec2{x + 4.f, 0.f}, ImVec2{x, 4.f}}) {
			points[i++] = {center.x + q.x * c - q.y * s, center.y + q.x * s + q.y * c};
		}
		list->AddPolyline(points.data(), 3, color, 0, 1.7f);
	}
}

bool button(const char* label, ImVec2 size, Style style, Icon icon) {
	// The hover colour fades with what the last frame saw; the label with an icon is drawn here, as
	// ImGui centres text only
	ImGuiID id = ImGui::GetID(label) ^ 0x5bd1e995u;
	auto known = eased.find(id);
	float hover = known != eased.end() ? known->second : 0.f;
	Palette colors = palette(style);
	ImU32 color = mix(colors.base, colors.hover, hover);
	ImGui::PushStyleColor(ImGuiCol_Button, color);
	ImGui::PushStyleColor(ImGuiCol_ButtonHovered, color);
	ImGui::PushStyleColor(ImGuiCol_ButtonActive, mix(colors.hover, TEXT, 0.15f));
	bool clicked;
	if (icon == Icon::None) {
		clicked = ImGui::Button(label, size);
	} else {
		constexpr float ICON = 16.f, GAP = 7.f;
		ImVec2 text = ImGui::CalcTextSize(label, nullptr, true);
		if (size.x == 0.f) {
			size.x = ICON + GAP + text.x + 2 * ImGui::GetStyle().FramePadding.x;
		}
		std::string hidden = std::string("##") + label;
		clicked = ImGui::Button(hidden.c_str(), size);
		ImVec2 a = ImGui::GetItemRectMin(), b = ImGui::GetItemRectMax();
		float x = std::floor((a.x + b.x - ICON - GAP - text.x) / 2), middle = (a.y + b.y) / 2;
		ImU32 ink = ImGui::GetColorU32(ImGuiCol_Text);
		drawIcon(ImGui::GetWindowDrawList(), icon, {x, std::floor(middle - ICON / 2)}, ink);
		ImGui::GetWindowDrawList()->AddText({x + ICON + GAP, std::floor(middle - text.y / 2)}, ink, label);
	}
	ImGui::PopStyleColor(3);
	if (hover > 0.f) {
		ImGui::GetWindowDrawList()->AddRect(ImGui::GetItemRectMin(), ImGui::GetItemRectMax(),
		                                    mix(ACCENT & ~IM_COL32_A_MASK, ACCENT, 0.55f * hover), RADIUS);
	}
	if (known == eased.end()) {
		eased[id] = 0.f;
	}
	ease(id, ImGui::IsItemHovered() ? 1.f : 0.f);
	return clicked;
}

FadeIn::FadeIn(const char* popup) {
	ImGuiID id = ImGui::GetID(popup) ^ 0x1b873593u;
	if (!ImGui::IsPopupOpen(popup)) {
		eased[id] = 0.f;
	}
	ImGui::PushStyleVar(ImGuiStyleVar_Alpha, std::max(0.02f, ease(id, 1.f)));
}

FadeIn::~FadeIn() {
	ImGui::PopStyleVar();
}

} // namespace gui::theme
