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

inline constexpr ImU32 BG = rgb(0x0e1118);
inline constexpr ImU32 PANEL = rgb(0x151a27);
inline constexpr ImU32 RAISED = rgb(0x1e2538);
inline constexpr ImU32 FIELD = rgb(0x0a0d14);
inline constexpr ImU32 LINE = rgb(0x2c3652);
inline constexpr ImU32 TEXT = rgb(0xe8ecf8);
inline constexpr ImU32 MUTED = rgb(0x98a4c2);
inline constexpr ImU32 BUTTON = rgb(0x263049);
inline constexpr ImU32 BUTTON_HOVER = rgb(0x36466f);
inline constexpr ImU32 ACCENT = rgb(0x6ea8ff);
inline constexpr ImU32 ACCENT_DIM = rgb(0x3054a6);
inline constexpr ImU32 ACCENT_HOVER = rgb(0x416bcb);
inline constexpr ImU32 GO = rgb(0x1f7448);
inline constexpr ImU32 GO_HOVER = rgb(0x27935b);
inline constexpr ImU32 GOOD = rgb(0x4fe08a);
inline constexpr ImU32 PROGRESS = rgb(0x2fb86b);
inline constexpr ImU32 WARNING = rgb(0xffb84d);
inline constexpr ImU32 DANGER = rgb(0xff6b7a);
// What is selected on the canvas, and a hue for each category of parts
inline constexpr ImU32 SELECT = rgb(0x45e0ff);
inline constexpr ImU32 GATES = rgb(0x6ea8ff);
inline constexpr ImU32 IO = rgb(0xffb454);
inline constexpr ImU32 WIRING = rgb(0xa3b8dc);
inline constexpr ImU32 PLEXERS = rgb(0xb18cff);
inline constexpr ImU32 FLIP_FLOPS = rgb(0xff7eb6);
inline constexpr ImU32 MEMORY = rgb(0xff8f6b);
inline constexpr ImU32 ARITHMETIC = rgb(0x9bdc5c);
inline constexpr ImU32 CHIPS = rgb(0x7f93ff);

inline constexpr ImU32 ON_ACCENT = IM_COL32(255, 255, 255, 255); // text on ACCENT_DIM

inline constexpr float RADIUS = 7.f;

// For ImGui's functions that take an ImVec4
ImVec4 vec(ImU32 color);
ImU32 mix(ImU32 a, ImU32 b, float t);

// Colours and spacing of ImGui's own widgets
void apply();

// Off: every value is at its target at once (for screenshots)
void setAnimated(bool animated);
bool isAnimated();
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
