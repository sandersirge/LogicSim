#pragma once

// Drawing the circuit onto an ImGui draw list: the grid, gate shapes, boxes, displays and wires,
// coloured by the live signal values.
#include "core/value.hpp"
#include "gui/geometry.hpp"

#include <functional>
#include <vector>

namespace gui {

// The colours now, here as in the dark theme (theme::setLight changes them). The same in the web
// version: web/src/app/canvas/painter.ts (theme.spec.ts checks that they agree)
namespace colors {
inline ImU32 CANVAS = IM_COL32(14, 17, 24, 255);
inline ImU32 GRID_DOT = IM_COL32(46, 55, 80, 255);
inline ImU32 BODY = IM_COL32(30, 37, 56, 255);
inline ImU32 OUTLINE = IM_COL32(138, 152, 186, 255);
inline ImU32 TEXT = IM_COL32(232, 236, 248, 255);
inline ImU32 MUTED = IM_COL32(152, 164, 194, 255);
inline ImU32 SELECTED = IM_COL32(69, 224, 255, 255);
inline ImU32 ERROR = IM_COL32(255, 92, 108, 255);
inline ImU32 ZERO = IM_COL32(32, 122, 78, 255);
// A 0 written on a part: lighter, so that it can be read
inline ImU32 ZERO_TEXT = IM_COL32(82, 184, 128, 255);
inline ImU32 ONE = IM_COL32(92, 240, 138, 255);
inline ImU32 UNKNOWN = IM_COL32(98, 126, 255, 255);
inline ImU32 PARTLY = IM_COL32(222, 184, 84, 255);
inline ImU32 FLOATING = IM_COL32(112, 120, 146, 255); // Z: nothing drives it
inline ImU32 WARNING = IM_COL32(255, 160, 46, 255);
inline ImU32 DISPLAY = IM_COL32(10, 12, 18, 255);
inline ImU32 LABEL = IM_COL32(24, 31, 49, 255);        // the boxes of names and notes
inline ImU32 SPOTLIGHT = IM_COL32(110, 168, 255, 255); // the light that follows the mouse
inline ImU32 LED_DEFAULT = IM_COL32(255, 70, 60, 255);
inline ImU32 LIT = IM_COL32(255, 255, 255, 255);   // what lit things are mixed with
inline ImU32 WELL = IM_COL32(28, 32, 40, 255);     // a switch's track, a probe's screen
inline ImU32 ON_VALUE = IM_COL32(15, 20, 25, 255); // a bit written on its value's colour
} // namespace colors

// The hue of a category of parts (theme.hpp)
ImU32 categoryColor(logic::Category category);
// Colour of a wire or pin carrying this value
ImU32 valueColor(logic::Value value);
// The same for a value written as text
ImU32 valueTextColor(logic::Value value);
// A colour from "#RRGGBB" (or the fallback)
ImU32 parseColor(const std::string& hex, ImU32 fallback);
// The colour with its opacity multiplied by alpha (0..1)
ImU32 withAlpha(ImU32 color, float alpha);

struct Look {
	bool selected = false;
	float hover = 0.f; // how much it is lit by the mouse over it, 0..1 (fades)
	bool error = false;
	bool ghost = false; // the component being placed, half transparent
	// The value on each pin (nullptr while there is no simulation)
	std::function<logic::Value(int pin)> pinValue;
};

// Fonts for text on the canvas, small to large: each text takes the first that is at least its size
// (none: ImGui's current font)
void setCanvasFonts(std::vector<ImFont*> fonts);

// The light that follows the mouse: where it is, how bright (0..1), and the seconds that its rings
// run on (negative: no rings)
struct Spotlight {
	ImVec2 at{0.f, 0.f};
	float strength = 0.f;
	double time = -1.0;
};

// The background: the light under the mouse, its rings and the grid's dots (brighter in the light)
void drawGrid(ImDrawList* list, const Camera& camera, ImVec2 min, ImVec2 max, const Spotlight& spot = {});
// How a note is drawn at a scale (pixels per grid unit): the height of its text, and its card, in
// pixels (an empty card while there is no font)
struct NoteBox {
	float pixels;
	ImVec2 size;
};
NoteBox noteBox(const std::string& text, float scale);
void drawComponent(ImDrawList* list, const Camera& camera, const Component& c, const ComponentSpec& spec,
                   const Look& look, const Library& library);
void drawWire(ImDrawList* list, const Camera& camera, const std::vector<Point>& path, ImU32 color,
              float thickness);
// The same half transparent, under a wire (without the round joints, which would show in it)
void drawHalo(ImDrawList* list, const Camera& camera, const std::vector<Point>& path, ImU32 color,
              float thickness);

} // namespace gui
