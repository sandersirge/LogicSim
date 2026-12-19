#pragma once

// The look of the window, the same in the web version: web/src/styles.scss has these colours under
// the same names (web/engine-tests/theme.spec.ts checks that they agree). Also the widgets that
// ImGui does not have: buttons whose colour fades, with an icon, and values that ease.
#include <imgui.h>

#include <cstdint>

namespace gui::theme {

constexpr ImU32 rgb(std::uint32_t hex) {
	return IM_COL32((hex >> 16) & 255, (hex >> 8) & 255, hex & 255, 255);
}

inline constexpr ImU32 BG = rgb(0x16181e);
inline constexpr ImU32 PANEL = rgb(0x1b1e27);
inline constexpr ImU32 RAISED = rgb(0x242936);
inline constexpr ImU32 FIELD = rgb(0x12141a);
inline constexpr ImU32 LINE = rgb(0x2d3241);
inline constexpr ImU32 TEXT = rgb(0xe6e8f0);
inline constexpr ImU32 MUTED = rgb(0x99a0b4);
inline constexpr ImU32 BUTTON = rgb(0x2a2f3d);
inline constexpr ImU32 BUTTON_HOVER = rgb(0x3a435c);
inline constexpr ImU32 ACCENT = rgb(0x78a5ff);
inline constexpr ImU32 ACCENT_DIM = rgb(0x3b5594);
inline constexpr ImU32 ACCENT_HOVER = rgb(0x4a69b4);
inline constexpr ImU32 GO = rgb(0x2f6b40);
inline constexpr ImU32 GO_HOVER = rgb(0x3a8a50);
inline constexpr ImU32 GOOD = rgb(0x59d980);
inline constexpr ImU32 PROGRESS = rgb(0x38b05c);
inline constexpr ImU32 WARNING = rgb(0xf6b860);
inline constexpr ImU32 DANGER = rgb(0xf06464);

inline constexpr float RADIUS = 7.f;

// For ImGui's functions that take an ImVec4
ImVec4 vec(ImU32 color);
ImU32 mix(ImU32 a, ImU32 b, float t);

// Colours and spacing of ImGui's own widgets
void apply();

// Off: every value is at its target at once (for screenshots)
void setAnimated(bool animated);
// `value` moved towards `target` by one frame
float approach(float value, float target);
// The same with the value kept per id; it starts at the target
float ease(ImGuiID id, float target);

enum class Icon { None, Play, Pause, StepTick, StepEvent, Reset, Fit, Learn, Search };
// An icon 16 pixels wide and high
void drawIcon(ImDrawList* list, Icon icon, ImVec2 at, ImU32 color);
// "«" (turn = 1) to "»" (turn = 0), around its centre
void drawChevrons(ImDrawList* list, ImVec2 center, float turn, ImU32 color);

enum class Style { Plain, Primary, Go, Danger };
// ImGui::Button whose colour fades when the mouse comes and goes
bool button(const char* label, ImVec2 size = {0.f, 0.f}, Style style = Style::Plain, Icon icon = Icon::None);

// Fades in the popup that is begun while this is alive: theme::FadeIn fade("name"); BeginPopupModal("name")
class FadeIn {
public:
	explicit FadeIn(const char* popup);
	~FadeIn();
	FadeIn(const FadeIn&) = delete;
	FadeIn& operator=(const FadeIn&) = delete;
};

} // namespace gui::theme
