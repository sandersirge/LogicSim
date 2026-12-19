#include "gui/timing_panel.hpp"
#include "gui/theme.hpp"

#include "core/timing.hpp"

#include <imgui_stdlib.h>

#include <algorithm>
#include <cmath>
#include <format>
#include <vector>

namespace gui {

namespace {

constexpr float NAMES_WIDTH = 170.f;
constexpr float AXIS_HEIGHT = 20.f;
constexpr double MIN_TICKS_PER_PIXEL = 1.0 / 64.0;
constexpr double MAX_TICKS_PER_PIXEL = 1e6;

const ImU32 ONE = IM_COL32(90, 230, 120, 255);
const ImU32 ZERO = IM_COL32(40, 130, 70, 255);
const ImU32 UNKNOWN = IM_COL32(90, 140, 255, 255);
const ImU32 UNKNOWN_FILL = IM_COL32(90, 140, 255, 60);
const ImU32 BUS = IM_COL32(150, 200, 255, 255);
const ImU32 GRID_LINE = IM_COL32(255, 255, 255, 22);
const ImU32 TEXT = IM_COL32(220, 225, 235, 255);
const ImU32 MUTED = IM_COL32(150, 158, 175, 255);
const ImU32 CURSOR = IM_COL32(255, 255, 255, 120);
const ImU32 MARK = IM_COL32(246, 170, 60, 230);

// A step for the time axis: 1, 2 or 5 times a power of ten, at least minTicks
double niceStep(double minTicks) {
	double power = std::pow(10.0, std::floor(std::log10(std::max(minTicks, 1.0))));
	for (double f : {1.0, 2.0, 5.0, 10.0}) {
		if (f * power >= minTicks) {
			return std::max(1.0, f * power);
		}
	}
	return 10.0 * power;
}

} // namespace

void TimingPanel::draw(Editor& editor, ImVec2 pos, ImVec2 size, ImGuiWindowFlags flags) {
	ImGui::SetNextWindowPos(pos);
	ImGui::SetNextWindowSize(size);
	ImGui::Begin("Timing diagram", nullptr, flags);
	ImGui::GetWindowDrawList()->AddLine(pos, {pos.x + size.x, pos.y}, theme::LINE);
	toolbar(editor);
	if (!editor.editPath().empty()) {
		ImGui::TextDisabled(
		    "The timing diagram shows the main circuit's signals: go back to it to see them.");
		ImGui::End();
		return;
	}
	if (editor.timingSignals().empty()) {
		ImGui::Spacing();
		ImGui::TextWrapped(
		    "Right-click a wire or a pin and choose Show in timing diagram, or select a part and press "
		    "Show in timing diagram in its properties. The signals are drawn here over time.");
		ImGui::End();
		return;
	}
	float rowHeight = ImGui::GetTextLineHeight() + 18.f;
	ImGui::BeginChild("rows", {0.f, 0.f}, ImGuiChildFlags_None, ImGuiWindowFlags_NoScrollWithMouse);
	ImVec2 start = ImGui::GetCursorScreenPos();
	float width = ImGui::GetContentRegionAvail().x;
	float rowsHeight = AXIS_HEIGHT + rowHeight * static_cast<float>(editor.timingSignals().size());
	ImGui::BeginGroup();
	ImGui::Dummy({NAMES_WIDTH, AXIS_HEIGHT});
	names(editor, rowHeight);
	ImGui::EndGroup();
	ImGui::SameLine(0.f, 0.f);
	waves(editor, {start.x + NAMES_WIDTH, start.y}, {std::max(40.f, width - NAMES_WIDTH), rowsHeight},
	      rowHeight);
	ImGui::EndChild();
	ImGui::End();
}

void TimingPanel::toolbar(Editor& editor) {
	ImGui::AlignTextToFramePadding();
	ImGui::TextUnformatted("Timing diagram");
	ImGui::SameLine(0.f, 16.f);
	ImGui::Checkbox("Follow", &follow_);
	ImGui::SetItemTooltip("Keep the newest ticks in view while the simulation runs");
	ImGui::SameLine();
	if (theme::button("Zoom in")) {
		ticksPerPixel_ = std::max(MIN_TICKS_PER_PIXEL, ticksPerPixel_ / 1.5);
	}
	ImGui::SameLine();
	if (theme::button("Zoom out")) {
		ticksPerPixel_ = std::min(MAX_TICKS_PER_PIXEL, ticksPerPixel_ * 1.5);
	}
	ImGui::SameLine();
	if (theme::button("Clear")) {
		editor.clearHistories();
		markA_.reset();
		markB_.reset();
	}
	ImGui::SetItemTooltip("Forget what was recorded so far (Reset does too)");
	ImGui::SameLine();
	if (theme::button("Copy as CSV")) {
		std::vector<logic::TimingTrack> tracks;
		for (size_t i = 0; i < editor.timingSignals().size(); i++) {
			tracks.push_back({editor.signalName(i), editor.signalWidth(i), editor.signalHistory(i)});
		}
		ImGui::SetClipboardText(logic::timingCsv(tracks, editor.time()).c_str());
		copied_ = "Copied";
	}
	ImGui::SetItemTooltip("Every tick at which a signal changed, with the value of each");
	if (!copied_.empty()) {
		ImGui::SameLine();
		ImGui::TextDisabled("%s", copied_.c_str());
	}
	ImGui::SameLine(0.f, 16.f);
	if (markA_ && markB_) {
		auto a = static_cast<long long>(*markA_), b = static_cast<long long>(*markB_);
		ImGui::Text("Marks at %lld and %lld: %lld ticks apart", a, b, std::llabs(b - a));
	} else if (markA_) {
		ImGui::TextDisabled("Mark at %llu: click again for a second mark",
		                    static_cast<unsigned long long>(*markA_));
	} else {
		ImGui::TextDisabled("Click: marks; wheel: zoom; right-drag: scroll");
	}
}

void TimingPanel::names(Editor& editor, float rowHeight) {
	const auto& signals = editor.timingSignals();
	for (size_t i = 0; i < signals.size(); i++) {
		ImGui::PushID(static_cast<int>(i));
		std::string name = editor.signalName(i);
		if (renaming_ == static_cast<int>(i)) {
			ImGui::SetNextItemWidth(NAMES_WIDTH - 8.f);
			if (ImGui::IsWindowAppearing() || !ImGui::IsAnyItemActive()) {
				ImGui::SetKeyboardFocusHere();
			}
			bool done = ImGui::InputText("##name", &renameText_, ImGuiInputTextFlags_EnterReturnsTrue);
			if (done || ImGui::IsItemDeactivated()) {
				editor.renameSignal(i, renameText_);
				renaming_ = -1;
			}
			ImGui::Dummy({0.f, rowHeight - ImGui::GetFrameHeightWithSpacing()});
		} else {
			ImGui::Selectable(name.c_str(), false, ImGuiSelectableFlags_AllowDoubleClick,
			                  {NAMES_WIDTH - 8.f, rowHeight - ImGui::GetStyle().ItemSpacing.y});
			if (ImGui::IsItemHovered() && ImGui::IsMouseDoubleClicked(ImGuiMouseButton_Left)) {
				renaming_ = static_cast<int>(i);
				renameText_ = signals[i].name.empty() ? name : signals[i].name;
			}
			ImGui::SetItemTooltip("Double-click to rename; right-click for more");
			if (ImGui::BeginPopupContextItem("signal")) {
				if (ImGui::MenuItem("Rename")) {
					renaming_ = static_cast<int>(i);
					renameText_ = name;
				}
				if (ImGui::MenuItem("Move up", nullptr, false, i > 0)) {
					editor.moveSignal(i, -1);
				}
				if (ImGui::MenuItem("Move down", nullptr, false, i + 1 < signals.size())) {
					editor.moveSignal(i, 1);
				}
				if (ImGui::MenuItem("Remove")) {
					editor.removeSignal(i);
				}
				ImGui::EndPopup();
			}
		}
		ImGui::PopID();
		if (i >= editor.timingSignals().size()) {
			break; // removed
		}
	}
}

void TimingPanel::waves(Editor& editor, ImVec2 origin, ImVec2 size, float rowHeight) {
	ImGui::InvisibleButton("waves", size,
	                       ImGuiButtonFlags_MouseButtonLeft | ImGuiButtonFlags_MouseButtonRight |
	                           ImGuiButtonFlags_MouseButtonMiddle);
	ImDrawList* list = ImGui::GetWindowDrawList();
	const ImGuiIO& io = ImGui::GetIO();
	auto now = static_cast<double>(editor.time());

	// The ticks in view
	double span = size.x * ticksPerPixel_;
	if (follow_) {
		end_ = std::max(now, span);
	}
	double left = end_ - span;
	auto xOf = [&](double tick) { return origin.x + static_cast<float>((tick - left) / ticksPerPixel_); };
	auto tickAt = [&](float x) { return left + (x - origin.x) * ticksPerPixel_; };

	// Zoom with the wheel around the tick under the mouse; scroll by dragging
	bool hovered = ImGui::IsItemHovered();
	if (hovered && io.MouseWheel != 0.f) {
		double at = tickAt(io.MousePos.x);
		ticksPerPixel_ = std::clamp(ticksPerPixel_ * (io.MouseWheel > 0 ? 1 / 1.25 : 1.25),
		                            MIN_TICKS_PER_PIXEL, MAX_TICKS_PER_PIXEL);
		end_ = at + (origin.x + size.x - io.MousePos.x) * ticksPerPixel_;
		follow_ = end_ >= now;
		span = size.x * ticksPerPixel_;
		left = end_ - span;
	}
	for (ImGuiMouseButton button : {ImGuiMouseButton_Right, ImGuiMouseButton_Middle}) {
		if (ImGui::IsItemActive() && ImGui::IsMouseDragging(button, 2.f)) {
			end_ = std::max(span * 0.25, end_ - io.MouseDelta.x * ticksPerPixel_);
			follow_ = false;
			left = end_ - span;
		}
	}
	if (ImGui::IsItemHovered() && ImGui::IsMouseReleased(ImGuiMouseButton_Right) &&
	    io.MouseDragMaxDistanceSqr[ImGuiMouseButton_Right] < 4.f) {
		markA_.reset();
		markB_.reset();
	}
	if (ImGui::IsItemClicked(ImGuiMouseButton_Left)) {
		auto tick = static_cast<logic::Tick>(std::max(0.0, std::round(tickAt(io.MousePos.x))));
		if (!markA_ || markB_) {
			markA_ = tick;
			markB_.reset();
		} else {
			markB_ = tick;
		}
	}

	list->PushClipRect(origin, {origin.x + size.x, origin.y + size.y}, true);
	// Time axis and grid
	double step = niceStep(70.0 * ticksPerPixel_);
	for (double t = std::max(0.0, std::ceil(left / step) * step); t <= end_; t += step) {
		float x = xOf(t);
		list->AddLine({x, origin.y + AXIS_HEIGHT - 4.f}, {x, origin.y + size.y}, GRID_LINE);
		list->AddText({x + 3.f, origin.y + 2.f}, MUTED, std::format("{}", static_cast<long long>(t)).c_str());
	}
	float nowX = xOf(now);
	list->AddLine({nowX, origin.y}, {nowX, origin.y + size.y}, IM_COL32(255, 255, 255, 50));

	const auto& signals = editor.timingSignals();
	for (size_t i = 0; i < signals.size(); i++) {
		float top = origin.y + AXIS_HEIGHT + rowHeight * static_cast<float>(i) + 4.f;
		float bottom = top + rowHeight - 10.f;
		float mid = (top + bottom) / 2.f;
		const logic::History* h = editor.signalHistory(i);
		int width = editor.signalWidth(i);
		if (h == nullptr || h->changes.empty()) {
			list->AddText({origin.x + 6.f, top}, MUTED, "not connected");
			continue;
		}
		const auto& changes = h->changes;
		auto first = std::ranges::upper_bound(changes, static_cast<logic::Tick>(std::max(0.0, left)), {},
		                                      &logic::Change::tick);
		size_t k = first == changes.begin() ? 0 : static_cast<size_t>(first - changes.begin()) - 1;
		float previousY = -1.f;
		for (; k < changes.size(); k++) {
			auto from = static_cast<double>(changes[k].tick);
			double to = k + 1 < changes.size() ? static_cast<double>(changes[k + 1].tick) : now;
			if (from > end_) {
				break;
			}
			if (to < left) {
				continue;
			}
			float x0 = std::max(xOf(from), origin.x - 2.f);
			float x1 = std::min(xOf(to), origin.x + size.x + 2.f);
			x1 = std::max(x1, x0 + 1.f); // a one-tick glitch stays visible
			logic::Value v = changes[k].value;
			if (width == 1) {
				if (!v.fullyKnown()) {
					list->AddRectFilled({x0, top}, {x1, bottom}, UNKNOWN_FILL);
					list->AddLine({x0, mid}, {x1, mid}, UNKNOWN, 1.5f);
					previousY = mid;
				} else {
					float y = v.bits ? top : bottom;
					if (previousY >= 0.f && previousY != y) {
						list->AddLine({x0, previousY}, {x0, y}, v.bits ? ONE : ZERO, 1.5f);
					}
					list->AddLine({x0, y}, {x1, y}, v.bits ? ONE : ZERO, 2.f);
					previousY = y;
				}
			} else {
				// A bus: a box with slanted ends and its value in hex
				float slant = std::min(4.f, (x1 - x0) / 2.f);
				ImVec2 points[] = {{x0, mid}, {x0 + slant, top},    {x1 - slant, top},
				                   {x1, mid}, {x1 - slant, bottom}, {x0 + slant, bottom}};
				ImU32 color = v.fullyKnown() ? BUS : UNKNOWN;
				if (!v.fullyKnown()) {
					list->AddConvexPolyFilled(points, 6, UNKNOWN_FILL);
				}
				list->AddPolyline(points, 6, color, ImDrawFlags_Closed, 1.5f);
				std::string label = logic::timingLabel(v);
				ImVec2 textSize = ImGui::CalcTextSize(label.c_str());
				float visible0 = std::max(x0, origin.x), visible1 = std::min(x1, origin.x + size.x);
				if (visible1 - visible0 > textSize.x + 10.f) {
					list->AddText({(visible0 + visible1 - textSize.x) / 2.f, mid - textSize.y / 2.f}, TEXT,
					              label.c_str());
				}
			}
		}
	}

	// Marks and the cursor with every value at its tick
	for (const auto& mark : {markA_, markB_}) {
		if (mark) {
			float x = xOf(static_cast<double>(*mark));
			list->AddLine({x, origin.y}, {x, origin.y + size.y}, MARK, 1.5f);
		}
	}
	if (hovered) {
		auto tick = static_cast<logic::Tick>(std::max(0.0, std::round(tickAt(io.MousePos.x))));
		float x = xOf(static_cast<double>(tick));
		list->AddLine({x, origin.y}, {x, origin.y + size.y}, CURSOR);
		std::string tip = std::format("Tick {}", tick);
		for (size_t i = 0; i < signals.size(); i++) {
			const logic::History* h = editor.signalHistory(i);
			int width = editor.signalWidth(i);
			logic::Value v =
			    h != nullptr && tick <= editor.time() ? h->at(tick, width) : logic::Value::x(width);
			tip += std::format("\n{}: {}", editor.signalName(i), logic::timingLabel(v));
		}
		if (markA_) {
			tip += std::format("\n{} ticks from the mark",
			                   static_cast<long long>(tick) - static_cast<long long>(*markA_));
		}
		ImGui::SetTooltip("%s", tip.c_str());
	}
	list->PopClipRect();
}

} // namespace gui
