#include "gui/draw.hpp"

#include "gui/theme.hpp"

#include <algorithm>
#include <cfloat>
#include <cmath>
#include <numbers>
#include <string>
#include <utility>

namespace gui {

using logic::Kind;
using logic::Value;

ImU32 categoryColor(logic::Category category) {
	switch (category) {
	case logic::Category::Gates:
		return theme::GATES;
	case logic::Category::InputOutput:
		return theme::IO;
	case logic::Category::Wiring:
		return theme::WIRING;
	case logic::Category::Plexers:
		return theme::PLEXERS;
	case logic::Category::FlipFlops:
		return theme::FLIP_FLOPS;
	case logic::Category::Memory:
		return theme::MEMORY;
	case logic::Category::Arithmetic:
		return theme::ARITHMETIC;
	case logic::Category::Chips:
		break;
	}
	return theme::CHIPS;
}

ImU32 valueColor(Value v) {
	if (v.isZ()) {
		return colors::FLOATING;
	}
	if (v.isX()) {
		return colors::UNKNOWN;
	}
	if (!v.fullyKnown()) {
		return colors::PARTLY;
	}
	return v.bits != 0 ? colors::ONE : colors::ZERO;
}

ImU32 valueTextColor(Value v) {
	ImU32 color = valueColor(v);
	return color == colors::ZERO ? colors::ZERO_TEXT : color;
}

ImU32 parseColor(const std::string& hex, ImU32 fallback) {
	if (hex.size() != 7 || hex[0] != '#') {
		return fallback;
	}
	try {
		unsigned long rgb = std::stoul(hex.substr(1), nullptr, 16);
		return IM_COL32((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255, 255);
	} catch (...) {
		return fallback;
	}
}

ImU32 withAlpha(ImU32 color, float alpha) {
	ImU32 a = static_cast<ImU32>(static_cast<float>((color >> IM_COL32_A_SHIFT) & 255) * alpha);
	return (color & ~IM_COL32_A_MASK) | (a << IM_COL32_A_SHIFT);
}

namespace {

std::vector<ImFont*> canvasFonts;
constexpr ImU32 WHITE = IM_COL32(255, 255, 255, 255);

// Text sizes in pixels that keep the canvas readable when zoomed out: pin names smaller than
// PIN_LABEL_PIXELS are left out; names, values, labels and notes are drawn at least this tall
constexpr float PIN_LABEL_PIXELS = 9.f;
constexpr float TITLE_PIXELS = 11.f;
constexpr float NOTE_PIXELS = 14.f;
// Notes of more than two lines, zoomed far out: larger they would cover each other
constexpr float LONG_NOTE_PIXELS = 8.f;

ImU32 dim(ImU32 color, float factor) {
	auto channel = [&](int shift) {
		return static_cast<ImU32>(static_cast<float>((color >> shift) & 255) * factor) << shift;
	};
	return channel(IM_COL32_R_SHIFT) | channel(IM_COL32_G_SHIFT) | channel(IM_COL32_B_SHIFT) |
	       (color & IM_COL32_A_MASK);
}

ImFont* font(float pixels) {
	for (ImFont* font : canvasFonts) {
		if (font->FontSize >= pixels) {
			return font;
		}
	}
	return canvasFonts.empty() ? ImGui::GetFont() : canvasFonts.back();
}

ImVec2 measure(std::string_view s, float pixels) {
	return font(pixels)->CalcTextSizeA(pixels, FLT_MAX, 0.f, s.data(), s.data() + s.size());
}

// Draws one component in its own layout coordinates; every point goes through the rotation
struct Painter {
	ImDrawList* list;
	const Camera& camera;
	const Component& c;
	const ComponentSpec& spec;
	const Look& look;
	float alpha;
	ImU32 hue, body;

	float w() const { return static_cast<float>(spec.w); }
	float h() const { return static_cast<float>(spec.h); }
	float px(float units) const { return units * camera.scale(); }
	ImVec2 at(float x, float y) const { return camera.toScreen(localToWorld(c, spec, x, y)); }
	ImU32 col(ImU32 color) const { return withAlpha(color, alpha); }
	ImU32 outline() const { return col(outlineColor()); }
	ImU32 outlineColor() const {
		if (look.error) {
			return colors::ERROR;
		}
		if (look.selected) {
			return colors::SELECTED;
		}
		return theme::mix(theme::mix(colors::OUTLINE, hue, 0.6f), theme::mix(hue, WHITE, 0.3f), look.hover);
	}
	float lineWidth() const { return std::max(1.f, px(look.selected ? 0.13f : 0.08f + 0.05f * look.hover)); }
	// The glow under the part's edge while it is selected or hovered: its colour (0: none) and width
	ImU32 glow() const {
		float strength = look.selected ? 1.f : look.hover;
		return strength > 0.01f ? col(withAlpha(look.selected ? colors::SELECTED : hue, 0.28f * strength))
		                        : 0;
	}
	float glowWidth() const { return lineWidth() + std::max(4.f, px(0.36f)); }

	Value pin(int index) const {
		return look.pinValue && index >= 0 ? look.pinValue(index)
		                                   : Value::x(spec.pins[static_cast<size_t>(index)].width);
	}
	Value pin(std::string_view name) const { return pin(spec.pinIndex(name)); }

	void polygon(const std::vector<ImVec2>& local, ImU32 fill) const {
		std::vector<ImVec2> points;
		points.reserve(local.size());
		for (ImVec2 p : local) {
			points.push_back(at(p.x, p.y));
		}
		list->AddConcavePolyFilled(points.data(), static_cast<int>(points.size()), col(fill));
		if (ImU32 light = glow()) {
			list->AddPolyline(points.data(), static_cast<int>(points.size()), light, ImDrawFlags_Closed,
			                  glowWidth());
		}
		list->AddPolyline(points.data(), static_cast<int>(points.size()), outline(), ImDrawFlags_Closed,
		                  lineWidth());
	}

	void line(float x1, float y1, float x2, float y2, ImU32 color, float thickness) const {
		list->AddLine(at(x1, y1), at(x2, y2), col(color), std::max(1.f, px(thickness)));
	}

	// Axis-aligned on screen whatever the rotation
	void box(float x1, float y1, float x2, float y2, ImU32 fill, float rounding = 0.25f,
	         bool border = true) const {
		ImVec2 a = at(x1, y1), b = at(x2, y2);
		ImVec2 lo{std::min(a.x, b.x), std::min(a.y, b.y)}, hi{std::max(a.x, b.x), std::max(a.y, b.y)};
		list->AddRectFilled(lo, hi, col(fill), px(rounding));
		if (border) {
			if (ImU32 light = glow()) {
				list->AddRect(lo, hi, light, px(rounding), 0, glowWidth());
			}
			list->AddRect(lo, hi, outline(), px(rounding), 0, lineWidth());
		}
	}

	void circle(float x, float y, float r, ImU32 fill, bool border = true) const {
		list->AddCircleFilled(at(x, y), px(r), col(fill));
		if (border) {
			if (ImU32 light = glow()) {
				list->AddCircle(at(x, y), px(r), light, 0, glowWidth());
			}
			list->AddCircle(at(x, y), px(r), outline(), 0, lineWidth());
		}
	}

	// Text centred on a layout point (never rotated); size in grid units
	void text(float x, float y, std::string_view s, float size, ImU32 color) const {
		textAt(at(x, y), s, size, color);
	}
	// A name or value that should stay readable when zoomed out: drawn at least TITLE_PIXELS tall
	// as long as it fits in `width` grid units
	void title(float x, float y, std::string_view s, float size, ImU32 color, float width) const {
		textAt(at(x, y), s, size, color, 3.f, TITLE_PIXELS, px(width));
	}
	// Text smaller than hideBelow pixels is left out; smaller than atLeast pixels it is drawn larger,
	// but no wider than maxWidth pixels
	void textAt(ImVec2 center, std::string_view s, float size, ImU32 color, float hideBelow = 6.f,
	            float atLeast = 0.f, float maxWidth = FLT_MAX) const {
		float pixels = textPixels(s, size, hideBelow, atLeast, maxWidth);
		if (pixels > 0.f) {
			drawText(center, s, pixels, color);
		}
	}

	// The height the text is drawn at (0: left out)
	float textPixels(std::string_view s, float size, float hideBelow = 6.f, float atLeast = 0.f,
	                 float maxWidth = FLT_MAX) const {
		float natural = px(size);
		if (natural < hideBelow || s.empty()) {
			return 0.f;
		}
		float pixels = natural;
		if (atLeast > natural) {
			float large = measure(s, atLeast).x;
			float fit = large > maxWidth ? atLeast * maxWidth / large : atLeast;
			pixels = std::max(pixels, fit);
		}
		return pixels < 6.f ? 0.f : pixels;
	}

	void drawText(ImVec2 center, std::string_view s, float pixels, ImU32 color) const {
		ImVec2 extent = measure(s, pixels);
		list->AddText(font(pixels), pixels, ImVec2{center.x - extent.x / 2, center.y - extent.y / 2},
		              col(color), s.data(), s.data() + s.size());
	}

	// Text in a box with a border, as large as `size` around its centre
	void boxedText(ImVec2 center, std::string_view s, float pixels, ImVec2 size, float fill,
	               float border) const {
		float lit = look.selected || look.error ? 1.f : look.hover;
		ImVec2 a{center.x - size.x / 2, center.y - size.y / 2}, b{a.x + size.x, a.y + size.y};
		float rounding = std::min(pixels * 0.4f, size.y / 2);
		list->AddRectFilled(a, b, col(withAlpha(colors::LABEL, fill)), rounding);
		list->AddRect(a, b, col(withAlpha(outlineColor(), border + (1.f - border) * lit)), rounding, 0,
		              1.f + 0.5f * lit);
		drawText(center, s, pixels, colors::TEXT);
	}

	// The part's name in a box above it; zoomed out it is drawn larger, away from the part
	void label() const {
		float pixels = textPixels(c.label, 0.55f, 3.f, TITLE_PIXELS);
		if (pixels == 0.f) {
			return;
		}
		ImVec2 a = at(0.f, 0.f), b = at(w(), h());
		ImVec2 size{measure(c.label, pixels).x + pixels * 0.9f, pixels * 1.4f};
		ImVec2 center{(a.x + b.x) / 2, std::min(a.y, b.y) - std::max(2.f, px(0.1f)) - size.y / 2};
		boxedText(center, c.label, pixels, size, 0.9f, 0.7f);
	}

	// A text note: a card as large as its text
	void note() const {
		NoteBox box = noteBox(c.props.text, camera.scale());
		boxedText(at(w() / 2, h() / 2), c.props.text, box.pixels, box.size, 0.8f, 0.55f);
	}

	// The frame and tint around a selected part
	void selection() const {
		ImVec2 a = at(0.f, 0.f), b = at(w(), h());
		float m = std::max(4.f, px(0.35f));
		ImVec2 lo{std::min(a.x, b.x) - m, std::min(a.y, b.y) - m};
		ImVec2 hi{std::max(a.x, b.x) + m, std::max(a.y, b.y) + m};
		list->AddRectFilled(lo, hi, withAlpha(colors::SELECTED, 0.12f), m);
		list->AddRect(lo, hi, withAlpha(colors::SELECTED, 0.6f), m, 0, 1.5f);
	}

	// Pin names just inside the edge they sit on (left out when too small to read)
	void pinLabels(float size = 0.5f) const {
		for (const logic::PinSpec& p : spec.pins) {
			float x = static_cast<float>(p.x), y = static_cast<float>(p.y);
			float dx = p.x == 0 ? 1.f : p.x == spec.w ? -1.f : 0.f;
			float dy = dx != 0.f ? 0.f : p.y == 0 ? 1.f : -1.f;
			float inset = dx != 0.f ? 0.2f + size * 0.32f * static_cast<float>(p.name.size()) : 0.45f;
			textAt(at(x + dx * inset, y + dy * inset), p.name, size, colors::MUTED, PIN_LABEL_PIXELS);
		}
	}

	void pins() const {
		for (size_t i = 0; i < spec.pins.size(); i++) {
			const logic::PinSpec& p = spec.pins[i];
			ImU32 color = look.pinValue ? valueColor(pin(static_cast<int>(i))) : colors::OUTLINE;
			circle(static_cast<float>(p.x), static_cast<float>(p.y), p.width > 1 ? 0.16f : 0.12f, color,
			       false);
		}
	}

	void clockMarks() const {
		for (const logic::PinSpec& p : spec.pins) {
			if (p.name == "CLK" && p.x == 0) {
				float y = static_cast<float>(p.y);
				std::vector<ImVec2> tri{at(0.f, y - 0.3f), at(0.4f, y), at(0.f, y + 0.3f)};
				list->AddPolyline(tri.data(), 3, outline(), 0, lineWidth());
			}
		}
	}
};

// Quadratic Bezier points from a to b with control point q (without a)
void quadratic(std::vector<ImVec2>& out, ImVec2 a, ImVec2 q, ImVec2 b, int steps = 12) {
	for (int i = 1; i <= steps; i++) {
		float t = static_cast<float>(i) / static_cast<float>(steps), u = 1.f - t;
		out.push_back(
		    {u * u * a.x + 2 * u * t * q.x + t * t * b.x, u * u * a.y + 2 * u * t * q.y + t * t * b.y});
	}
}

void drawGate(const Painter& p) {
	Kind kind = p.c.kind;
	bool inverted = kind == Kind::Nand || kind == Kind::Nor || kind == Kind::Xnor;
	float top = 0.3f, bottom = p.h() - 0.3f, mid = p.h() / 2;
	float back = (kind == Kind::Xor || kind == Kind::Xnor) ? 0.65f : 0.3f;
	float front = inverted ? p.w() - 0.5f : p.w();
	std::vector<ImVec2> shape;
	bool curvedBack = kind != Kind::And && kind != Kind::Nand;
	if (!curvedBack) {
		// Flat back, half-ellipse front
		float ry = (bottom - top) / 2, rx = std::min(ry, (front - back) * 0.6f);
		shape.push_back({back, top});
		for (int i = 0; i <= 16; i++) {
			float angle =
			    -std::numbers::pi_v<float> / 2 + std::numbers::pi_v<float> * static_cast<float>(i) / 16.f;
			shape.push_back({front - rx + rx * std::cos(angle), mid + ry * std::sin(angle)});
		}
		shape.push_back({back, bottom});
	} else {
		float span = front - back;
		shape.push_back({back, top});
		quadratic(shape, {back, top}, {back + span * 0.6f, top}, {front, mid});
		quadratic(shape, {front, mid}, {back + span * 0.6f, bottom}, {back, bottom});
		quadratic(shape, {back, bottom}, {back + 0.8f, mid}, {back, top});
		shape.pop_back();
	}
	// Input stubs from the pins to the body
	for (const logic::PinSpec& pin : p.spec.pins) {
		if (pin.output) {
			continue;
		}
		float y = static_cast<float>(pin.y);
		float t = (y - top) / (bottom - top);
		float x = curvedBack ? back + 1.6f * t * (1 - t) : back;
		p.line(0.f, y, x, y, valueColor(p.pin(pin.name)), 0.08f);
	}
	p.polygon(shape, p.body);
	if (kind == Kind::Xor || kind == Kind::Xnor) {
		std::vector<ImVec2> extra{p.at(0.3f, top)};
		std::vector<ImVec2> local;
		quadratic(local, {0.3f, top}, {1.1f, mid}, {0.3f, bottom});
		for (ImVec2 v : local) {
			extra.push_back(p.at(v.x, v.y));
		}
		p.list->AddPolyline(extra.data(), static_cast<int>(extra.size()), p.outline(), 0, p.lineWidth());
	}
	if (inverted) {
		p.circle(p.w() - 0.25f, mid, 0.22f, p.body);
	}
}

void drawTriangle(const Painter& p) {
	bool inverted = p.c.kind == Kind::Not;
	float tip = inverted ? 1.5f : 1.95f;
	p.polygon({{0.15f, 0.3f}, {tip, 1.f}, {0.15f, 1.7f}}, p.body);
	if (inverted) {
		p.circle(1.75f, 1.f, 0.22f, p.body);
	}
}

void drawSevenSegment(const Painter& p) {
	p.box(0.f, 0.f, p.w(), p.h(), colors::DISPLAY);
	ImU32 on = parseColor(p.c.props.color, colors::LED_DEFAULT);
	ImU32 off = IM_COL32(48, 40, 44, 255);
	float l = 1.4f, r = 4.1f, t = 1.f, m = 4.5f, b = 8.f;
	struct Segment {
		float x1, y1, x2, y2;
	};
	const Segment segments[7] = {{l, t, r, t}, {r, t, r, m}, {r, m, r, b}, {l, b, r, b},
	                             {l, m, l, b}, {l, t, l, m}, {l, m, r, m}};
	for (int i = 0; i < 7; i++) {
		const Segment& s = segments[i];
		bool lit = p.pin(i).isOne();
		float inset = 0.25f;
		float dx = s.x1 == s.x2 ? 0.f : inset, dy = s.y1 == s.y2 ? 0.f : inset;
		p.line(s.x1 + dx, s.y1 + dy, s.x2 - dx, s.y2 - dy, lit ? on : off, 0.32f);
	}
	p.circle(r + 0.5f, b, 0.2f, p.pin(7).isOne() ? on : off, false);
	p.pinLabels(0.4f);
}

std::string bitsText(Value v) {
	return v.width == 1 ? v.binary() : v.hex();
}

void drawBody(const Painter& p, const Library& library) {
	const Component& c = p.c;
	float w = p.w(), h = p.h();
	switch (c.kind) {
	case Kind::And:
	case Kind::Or:
	case Kind::Nand:
	case Kind::Nor:
	case Kind::Xor:
	case Kind::Xnor:
		drawGate(p);
		break;
	case Kind::Not:
	case Kind::Buffer:
		drawTriangle(p);
		break;
	case Kind::TriState:
		p.line(1.f, 0.f, 1.f, 0.62f, valueColor(p.pin("EN")), 0.08f);
		drawTriangle(p);
		break;
	case Kind::PullUp:
	case Kind::PullDown: {
		// A resistor to 1 or 0
		p.box(0.15f, 0.35f, w - 0.1f, h - 0.35f, p.body);
		std::vector<ImVec2> zigzag{p.at(0.85f, 1.f)};
		for (int i = 0; i < 5; i++) {
			zigzag.push_back(p.at(0.95f + 0.18f * static_cast<float>(i), i % 2 == 0 ? 0.8f : 1.2f));
		}
		zigzag.push_back(p.at(w, 1.f));
		p.list->AddPolyline(zigzag.data(), static_cast<int>(zigzag.size()), p.col(colors::OUTLINE), 0,
		                    p.px(0.07f));
		p.text(0.5f, 1.f, c.kind == Kind::PullUp ? "1" : "0", 0.6f, colors::TEXT);
		break;
	}

	case Kind::Switch: {
		bool on = p.pin("out").isOne();
		p.box(0.1f, 0.1f, w - 0.1f, h - 0.1f, p.body);
		p.box(0.4f, 0.65f, 1.6f, 1.35f, on ? dim(colors::ONE, 0.6f) : IM_COL32(30, 33, 40, 255), 0.35f,
		      false);
		p.circle(on ? 1.25f : 0.75f, 1.f, 0.28f, on ? colors::ONE : colors::MUTED, false);
		break;
	}
	case Kind::Button: {
		bool on = p.pin("out").isOne();
		p.box(0.1f, 0.1f, w - 0.1f, h - 0.1f, p.body);
		p.circle(1.f, 1.f, 0.55f, on ? colors::ONE : IM_COL32(150, 60, 60, 255));
		break;
	}
	case Kind::Constant:
		p.box(0.2f, 0.3f, w, h - 0.3f, p.body);
		p.title(1.1f, 1.f, bitsText(Value::of(c.props.value, c.props.width)),
		        c.props.width > 4 ? 0.45f : 0.7f, colors::TEXT, w - 0.3f);
		break;
	case Kind::Clock: {
		Value v = p.pin("out");
		p.box(0.1f, 0.1f, w - 0.1f, h - 0.1f, p.body);
		std::vector<ImVec2> wave{p.at(0.4f, 1.3f), p.at(0.7f, 1.3f), p.at(0.7f, 0.7f), p.at(1.1f, 0.7f),
		                         p.at(1.1f, 1.3f), p.at(1.4f, 1.3f), p.at(1.4f, 0.7f), p.at(1.6f, 0.7f)};
		p.list->AddPolyline(wave.data(), static_cast<int>(wave.size()), p.col(valueColor(v)), 0,
		                    std::max(1.f, p.px(0.1f)));
		break;
	}
	case Kind::Led: {
		ImU32 on = parseColor(c.props.color, colors::LED_DEFAULT);
		Value v = p.pin("in");
		ImU32 fill = v.isOne() ? on : v.isX() ? IM_COL32(40, 46, 70, 255) : dim(on, 0.25f);
		if (v.isOne()) {
			p.circle(1.1f, 1.f, 0.95f, withAlpha(on, 0.25f), false);
		}
		p.circle(1.1f, 1.f, 0.75f, fill);
		break;
	}
	case Kind::InputPin:
	case Kind::OutputPin: {
		bool input = c.kind == Kind::InputPin;
		Value v = p.pin(input ? "out" : "in");
		p.box(0.f, 0.1f, w, h - 0.1f, p.body, input ? 0.1f : 0.6f);
		int width = c.props.width;
		float cell = w / static_cast<float>(std::max(width, 1));
		if (width == 1) {
			p.box(0.45f, 0.45f, w - 0.45f, h - 0.45f, valueColor(v), input ? 0.08f : 0.5f, false);
			p.text(w / 2, 1.f, v.binary(), 0.6f, IM_COL32(15, 20, 25, 255));
		} else {
			for (int i = 0; i < width; i++) {
				int bit = width - 1 - i;
				Value b = Value::make(v.bits >> bit, v.known >> bit, 1);
				p.text(cell * (static_cast<float>(i) + 0.5f), 1.f, b.binary(), 0.6f, valueTextColor(b));
			}
		}
		break;
	}
	case Kind::Probe: {
		Value v = p.pin("in");
		p.box(0.f, 0.3f, w, h - 0.3f, IM_COL32(26, 30, 38, 255), 0.2f);
		std::string s = v.width == 1 ? v.binary() : v.hex() + " " + v.decimal();
		p.title(w / 2, 1.f, s, v.width > 8 ? 0.42f : 0.55f, valueTextColor(v), w - 0.2f);
		break;
	}
	case Kind::SevenSegment:
		drawSevenSegment(p);
		break;
	case Kind::HexDisplay: {
		Value v = p.pin("in");
		p.box(0.f, 0.f, w, h, colors::DISPLAY);
		ImU32 on = parseColor(c.props.color, colors::LED_DEFAULT);
		const char* digits = "0123456789ABCDEF";
		std::string s = v.fullyKnown() ? std::string(1, digits[v.bits & 15]) : "?";
		p.text(w / 2, h / 2, s, 3.6f, v.fullyKnown() ? on : colors::UNKNOWN);
		break;
	}

	case Kind::Splitter:
	case Kind::Merger: {
		bool split = c.kind == Kind::Splitter;
		p.line(1.f, 0.5f, 1.f, h - 0.5f, p.outlineColor(), 0.22f + 0.06f * p.look.hover);
		for (const logic::PinSpec& pin : p.spec.pins) {
			float y = static_cast<float>(pin.y);
			p.line(static_cast<float>(pin.x), y, 1.f, y, valueColor(p.pin(pin.name)), 0.08f);
			if (pin.width < c.props.width) {
				p.text(split ? 1.55f : 0.45f, y - 0.35f, pin.name, 0.4f, colors::MUTED);
			}
		}
		break;
	}
	case Kind::Tunnel: {
		Value v = p.pin("io");
		p.polygon({{0.f, 1.f}, {0.7f, 0.35f}, {w, 0.35f}, {w, 1.65f}, {0.7f, 1.65f}}, p.body);
		p.title(1.8f, 1.f, c.props.text, 0.55f, valueTextColor(v), w - 0.7f);
		break;
	}
	case Kind::Text:
		p.note();
		break;

	case Kind::Mux:
		p.polygon({{0.f, 0.f}, {w, 1.f}, {w, h - 1.f}, {0.f, h}}, p.body);
		p.title(w / 2, h / 2, "MUX", 0.6f, colors::TEXT, w - 0.6f);
		p.pinLabels(0.48f);
		break;
	case Kind::Demux:
		p.polygon({{0.f, 1.f}, {w, 0.f}, {w, h}, {0.f, h - 1.f}}, p.body);
		p.title(w / 2, h / 2, "DMX", 0.6f, colors::TEXT, w - 0.6f);
		p.pinLabels(0.48f);
		break;
	case Kind::Decoder:
	case Kind::PriorityEncoder:
		p.box(0.f, 0.f, w, h, p.body, 0.15f);
		p.title(w / 2, 0.6f, c.kind == Kind::Decoder ? "DEC" : "PRI", 0.6f, colors::TEXT, w - 0.4f);
		p.pinLabels(0.48f);
		break;

	case Kind::Alu: {
		// The classic ALU shape: wide on the input side with a notch between A and B
		p.polygon({{0.f, 0.f},
		           {w, 1.5f},
		           {w, h - 1.5f},
		           {0.f, h},
		           {0.f, h * 0.58f},
		           {0.9f, h / 2},
		           {0.f, h * 0.42f}},
		          p.body);
		p.line(2.f, h, 2.f, h - 0.6f, valueColor(p.pin("OP")), 0.08f);
		p.text(w * 0.58f, h / 2, "ALU", 0.6f, colors::TEXT);
		p.pinLabels(0.42f);
		break;
	}

	case Kind::Chip: {
		const logic::ChipDef* def = library.find(c.props.chip);
		ImU32 tint = def ? parseColor(def->color, IM_COL32(52, 70, 104, 255)) : colors::ERROR;
		p.box(0.f, 0.f, w, h, dim(tint, 0.55f), 0.2f);
		p.title(w / 2, 0.55f, c.props.chip, 0.5f, colors::TEXT, w - 0.4f);
		p.pinLabels(0.5f);
		break;
	}

	default: {
		// Flip-flops and memories: a box with a title, pin names and the clock triangle
		p.box(0.f, 0.f, w, h, p.body, 0.15f);
		const char* title = "";
		switch (c.kind) {
		case Kind::SrLatch:
			title = "SR";
			break;
		case Kind::DLatch:
			title = "D latch";
			break;
		case Kind::DFlipFlop:
			title = "D FF";
			break;
		case Kind::JkFlipFlop:
			title = "JK FF";
			break;
		case Kind::TFlipFlop:
			title = "T FF";
			break;
		case Kind::Register:
			title = "REG";
			break;
		case Kind::Counter:
			title = "CNT";
			break;
		case Kind::Ram:
			title = "RAM";
			break;
		case Kind::Rom:
			title = "ROM";
			break;
		case Kind::Adder:
			title = "ADD";
			break;
		case Kind::Comparator:
			title = "CMP";
			break;
		default:
			break;
		}
		bool showsValue = c.kind == Kind::Register || c.kind == Kind::Counter;
		p.title(w / 2, h / 2 - (showsValue ? 0.45f : 0.f), title, 0.6f, colors::TEXT, w - 0.6f);
		if (showsValue) {
			Value q = p.pin("Q");
			p.title(w / 2, h / 2 + 0.45f, q.hex(), 0.6f, valueTextColor(q), w - 0.6f);
		}
		p.pinLabels(0.5f);
		p.clockMarks();
		break;
	}
	}
}

} // namespace

NoteBox noteBox(const std::string& text, float scale) {
	const bool isLong = std::ranges::count(text, '\n') > 1;
	const float pixels =
	    std::max(0.7f * scale, isLong ? std::clamp(scale, LONG_NOTE_PIXELS, NOTE_PIXELS) : NOTE_PIXELS);
	if (ImGui::GetCurrentContext() == nullptr || font(pixels) == nullptr) {
		return {pixels, {0.f, 0.f}}; // in tests, or before the first frame
	}
	ImVec2 size = measure(text, pixels);
	return {pixels, {size.x + pixels * 1.2f, size.y + pixels * 0.8f}};
}

void setCanvasFonts(std::vector<ImFont*> fonts) {
	canvasFonts = std::move(fonts);
}

namespace {

constexpr float SPOT_RADIUS = 180.f; // pixels
constexpr double RING_SECONDS = 2.8; // a ring runs from the mouse to the edge of the light

// A light that fades out towards its edge: rings of triangles whose corners have their own colours
void drawSpotlight(ImDrawList* list, const Spotlight& spot) {
	constexpr int SIDES = 48, RINGS = 6;
	const ImVec2 uv = ImGui::GetFontTexUvWhitePixel();
	list->PrimReserve(SIDES * (3 + (RINGS - 1) * 6), 1 + SIDES * RINGS);
	const unsigned first = list->_VtxCurrentIdx;
	auto light = [&](int ring) {
		float out = 1.f - static_cast<float>(ring) / RINGS;
		return withAlpha(colors::SPOTLIGHT, 0.28f * spot.strength * out * out);
	};
	list->PrimWriteVtx(spot.at, uv, light(0));
	for (int ring = 1; ring <= RINGS; ring++) {
		float r = SPOT_RADIUS * static_cast<float>(ring) / RINGS;
		for (int i = 0; i < SIDES; i++) {
			float angle = 2.f * std::numbers::pi_v<float> * static_cast<float>(i) / SIDES;
			list->PrimWriteVtx({spot.at.x + r * std::cos(angle), spot.at.y + r * std::sin(angle)}, uv,
			                   light(ring));
		}
	}
	auto index = [&](int ring, int i) {
		return static_cast<ImDrawIdx>(first + 1 + static_cast<unsigned>((ring - 1) * SIDES + i % SIDES));
	};
	for (int i = 0; i < SIDES; i++) {
		list->PrimWriteIdx(static_cast<ImDrawIdx>(first));
		list->PrimWriteIdx(index(1, i));
		list->PrimWriteIdx(index(1, i + 1));
		for (int ring = 1; ring < RINGS; ring++) {
			for (ImDrawIdx corner : {index(ring, i), index(ring + 1, i), index(ring + 1, i + 1),
			                         index(ring, i), index(ring + 1, i + 1), index(ring, i + 1)}) {
				list->PrimWriteIdx(corner);
			}
		}
	}
	if (spot.time < 0.0) {
		return;
	}
	for (double offset : {0.0, 0.5}) {
		float t = static_cast<float>(std::fmod(spot.time / RING_SECONDS + offset, 1.0));
		float alpha = 0.5f * spot.strength * std::min(1.f, 8.f * t) * (1.f - t) * (1.f - t);
		list->AddCircle(spot.at, 10.f + (SPOT_RADIUS - 10.f) * t, withAlpha(colors::SPOTLIGHT, alpha), 64,
		                1.5f);
	}
}

} // namespace

void drawGrid(ImDrawList* list, const Camera& camera, ImVec2 min, ImVec2 max, const Spotlight& spot) {
	list->AddRectFilled(min, max, colors::CANVAS);
	const bool lit = spot.strength > 0.01f;
	if (lit) {
		drawSpotlight(list, spot);
	}
	float step = camera.scale();
	int every = step < 8.f ? 4 : 1;
	ImVec2 first = camera.toWorld(min), last = camera.toWorld(max);
	int x0 = static_cast<int>(std::floor(first.x)), x1 = static_cast<int>(std::ceil(last.x));
	int y0 = static_cast<int>(std::floor(first.y)), y1 = static_cast<int>(std::ceil(last.y));
	float r = std::max(1.f, step * 0.05f);
	for (int y = y0; y <= y1; y++) {
		if (y % every != 0) {
			continue;
		}
		for (int x = x0; x <= x1; x++) {
			if (x % every != 0) {
				continue;
			}
			ImVec2 s = camera.toScreen(Point{x, y});
			float nearness = 0.f;
			if (lit) {
				float distance = std::hypot(s.x - spot.at.x, s.y - spot.at.y);
				nearness = std::max(0.f, 1.f - distance / SPOT_RADIUS) * spot.strength;
			}
			list->AddRectFilled({s.x - r / 2, s.y - r / 2}, {s.x + r / 2, s.y + r / 2},
			                    nearness > 0.f
			                        ? theme::mix(colors::GRID_DOT, colors::SPOTLIGHT, 0.8f * nearness)
			                        : colors::GRID_DOT);
		}
	}
}

void drawComponent(ImDrawList* list, const Camera& camera, const Component& c, const ComponentSpec& spec,
                   const Look& look, const Library& library) {
	ImU32 hue = categoryColor(logic::info(c.kind).category);
	if (c.kind == Kind::Chip) {
		if (const logic::ChipDef* def = library.find(c.props.chip)) {
			hue = theme::mix(parseColor(def->color, theme::CHIPS), WHITE, 0.4f);
		}
	}
	Painter painter{
	    list, camera, c, spec, look, look.ghost ? 0.5f : 1.f, hue, theme::mix(colors::BODY, hue, 0.1f)};
	if (look.selected && c.kind != Kind::Text) {
		painter.selection();
	}
	drawBody(painter, library);
	painter.pins();
	if (c.kind != Kind::Text) {
		painter.label();
	}
}

void drawWire(ImDrawList* list, const Camera& camera, const std::vector<Point>& path, ImU32 color,
              float thickness) {
	if (path.size() < 2) {
		return;
	}
	std::vector<ImVec2> points;
	for (Point p : path) {
		points.push_back(camera.toScreen(p));
	}
	list->AddPolyline(points.data(), static_cast<int>(points.size()), color, 0,
	                  std::max(1.f, thickness * camera.scale()));
	// Round joints at the corners
	for (size_t i = 1; i + 1 < points.size(); i++) {
		list->AddCircleFilled(points[i], std::max(0.5f, thickness * camera.scale() / 2), color);
	}
}

void drawHalo(ImDrawList* list, const Camera& camera, const std::vector<Point>& path, ImU32 color,
              float thickness) {
	std::vector<ImVec2> points;
	for (Point p : path) {
		points.push_back(camera.toScreen(p));
	}
	if (points.size() >= 2) {
		list->AddPolyline(points.data(), static_cast<int>(points.size()), color, 0,
		                  thickness * camera.scale());
	}
}

} // namespace gui
