#include "gui/command_list.hpp"

#include "core/commands.hpp"
#include "gui/draw.hpp"
#include "gui/theme.hpp"

#include <imgui.h>
#include <imgui_stdlib.h>

#include <algorithm>
#include <format>
#include <utility>

namespace gui {

namespace {

void addItems(std::vector<Command>& commands, const std::vector<MenuItem>& items, const std::string& group) {
	for (const MenuItem& item : items) {
		if (!item.enabled) {
			continue;
		}
		if (!item.items.empty()) {
			addItems(commands, item.items, group + " > " + item.label);
		} else if (item.action) {
			std::string title = item.label;
			if (title.ends_with("...")) {
				title.resize(title.size() - 3);
			}
			commands.push_back({title, group, item.shortcut, item.action});
		}
	}
}

using Rows = std::vector<std::pair<const char*, const char*>>;

void shortcutRows(const char* title, const Rows& rows) {
	ImGui::TextColored(theme::vec(theme::ACCENT), "%s", title);
	if (ImGui::BeginTable(title, 2, ImGuiTableFlags_SizingFixedFit)) {
		ImGui::TableSetupColumn("", ImGuiTableColumnFlags_WidthFixed, 190.f);
		ImGui::TableSetupColumn("", ImGuiTableColumnFlags_WidthStretch);
		for (const auto& [keys, what] : rows) {
			ImGui::TableNextColumn();
			ImGui::TextUnformatted(keys);
			ImGui::TableNextColumn();
			ImGui::PushStyleColor(ImGuiCol_Text, theme::vec(theme::MUTED));
			ImGui::TextWrapped("%s", what);
			ImGui::PopStyleColor();
		}
		ImGui::EndTable();
	}
	ImGui::Dummy({0.f, 8.f});
}

} // namespace

std::vector<Command> menuCommands(const std::vector<Menu>& menus) {
	std::vector<Command> commands;
	for (const Menu& menu : menus) {
		addItems(commands, menu.items, menu.label);
	}
	return commands;
}

void CommandList::open(std::vector<Command> commands, std::string query) {
	commands_ = std::move(commands);
	query_ = std::move(query);
	at_ = 0;
	opened_ = true;
}

void CommandList::draw() {
	const bool appearing = std::exchange(opened_, false);
	if (appearing) {
		ImGui::OpenPopup("Commands");
	}
	const ImVec2 screen = ImGui::GetMainViewport()->Size;
	ImGui::SetNextWindowPos({screen.x / 2, 110.f}, ImGuiCond_Always, {0.5f, 0.f});
	ImGui::SetNextWindowSize({600.f, 0.f});
	theme::FadeIn fade("Commands");
	if (!ImGui::BeginPopup("Commands")) {
		return;
	}
	if (appearing) {
		ImGui::SetKeyboardFocusHere();
	}
	ImGui::SetNextItemWidth(-1.f);
	ImGui::PushStyleVar(ImGuiStyleVar_FramePadding, {12.f, 9.f});
	bool enter = ImGui::InputTextWithHint("##query", "Search commands, parts and labels", &query_,
	                                      ImGuiInputTextFlags_EnterReturnsTrue);
	ImGui::PopStyleVar();
	const bool typed = ImGui::IsItemEdited();

	std::vector<int> scores;
	for (const Command& c : commands_) {
		scores.push_back(logic::matchScore(c.title, c.group, query_));
	}
	const std::vector<std::size_t> found = logic::byScore(scores);
	const int count = static_cast<int>(found.size());
	int by = 0;
	if (typed) {
		at_ = 0;
	} else if (count > 0) {
		by = ImGui::IsKeyPressed(ImGuiKey_DownArrow) ? 1 : ImGui::IsKeyPressed(ImGuiKey_UpArrow) ? -1 : 0;
		at_ = (at_ + by + count) % count;
	}

	int picked = enter && count > 0 ? at_ : -1;
	ImGui::BeginChild("list", {0.f, 400.f});
	if (typed) {
		ImGui::SetScrollY(0.f);
	}
	if (found.empty()) {
		ImGui::TextDisabled("Nothing is called that");
	}
	const ImVec2 moved = ImGui::GetIO().MouseDelta;
	for (int i = 0; i < count; i++) {
		const Command& c = commands_[found[static_cast<std::size_t>(i)]];
		ImGui::PushID(i);
		const float width = ImGui::GetContentRegionAvail().x;
		if (ImGui::Selectable("##command", i == at_, ImGuiSelectableFlags_None, {width, 24.f})) {
			picked = i;
		}
		if (ImGui::IsItemHovered() && (moved.x != 0.f || moved.y != 0.f)) {
			at_ = i;
		}
		if (i == at_ && by != 0) {
			ImGui::SetScrollHereY(0.5f);
		}
		const ImVec2 a = ImGui::GetItemRectMin();
		const float y = a.y + (ImGui::GetItemRectSize().y - ImGui::GetTextLineHeight()) / 2;
		const bool current = i == at_ || ImGui::IsItemHovered();
		const ImU32 ink = current ? theme::ON_ACCENT : theme::TEXT, soft = current ? ink : theme::MUTED;
		ImDrawList* list = ImGui::GetWindowDrawList();
		list->AddText({a.x + 10.f, y}, soft, c.group.c_str());
		const float start = std::max(130.f, ImGui::CalcTextSize(c.group.c_str()).x + 24.f);
		list->AddText({a.x + start, y}, ink, c.title.c_str());
		const float shortcut = ImGui::CalcTextSize(c.shortcut.c_str()).x;
		list->AddText({a.x + width - shortcut - 10.f, y}, soft, c.shortcut.c_str());
		ImGui::PopID();
	}
	ImGui::EndChild();
	std::function<void()> run;
	if (picked >= 0) {
		run = commands_[found[static_cast<std::size_t>(picked)]].run;
		ImGui::CloseCurrentPopup();
	}
	ImGui::EndPopup();
	if (run) {
		run();
	}
}

void drawShortcuts(bool& open) {
	constexpr const char* TITLE = "Keyboard and mouse";
	if (std::exchange(open, false)) {
		ImGui::OpenPopup(TITLE);
	}
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Always, {0.5f, 0.5f});
	ImGui::SetNextWindowSize({940.f, 0.f});
	theme::FadeIn fade(TITLE);
	bool shown = true;
	if (!ImGui::BeginPopupModal(TITLE, &shown,
	                            ImGuiWindowFlags_NoResize | ImGuiWindowFlags_NoSavedSettings)) {
		return;
	}
	ImGui::Dummy({0.f, 2.f});
	if (ImGui::BeginTable("groups", 2, ImGuiTableFlags_SizingStretchSame)) {
		ImGui::TableNextColumn();
		shortcutRows("MOUSE", {{"Click a part, then the grid", "place it (Shift: place more)"},
		                       {"Drag from pin to pin", "a wire; a click on the grid adds a bend"},
		                       {"Drag from a wire", "a branch of it"},
		                       {"Drag a part", "move it; on the grid: select an area"},
		                       {"Click a switch, input pin", "flip it; hold a button"},
		                       {"Double click", "open a chip; edit a label or note"},
		                       {"Right click", "a menu; or stop placing and wiring"},
		                       {"Right or middle drag", "move the view"},
		                       {"Wheel", "zoom"}});
		shortcutRows("EDITING", {{"Ctrl+Z  Ctrl+Y", "undo, redo"},
		                         {"Ctrl+C  Ctrl+X  Ctrl+V", "copy, cut, paste"},
		                         {"Ctrl+D", "duplicate"},
		                         {"Ctrl+A", "select all"},
		                         {"Arrow keys", "move the selection (Shift: by 5)"},
		                         {"R", "rotate"},
		                         {"F2", "edit the label or note"},
		                         {"Del", "delete"},
		                         {"Esc", "stop, select nothing"}});
		ImGui::TableNextColumn();
		shortcutRows("SIMULATION", {{"Space", "run or pause"}, {".", "one tick"}});
		shortcutRows("VIEW AND WINDOW", {{"Ctrl+K", "search all commands"},
		                                 {"F", "fit the circuit"},
		                                 {"+  -  0", "zoom in, out, to 100%"},
		                                 {"T  P", "toolbox, properties"},
		                                 {"S", "search the parts"},
		                                 {"Ctrl+T", "truth table"},
		                                 {"F1", "lessons"},
		                                 {"?", "this window"},
		                                 {"Ctrl+N  Ctrl+O  Ctrl+S", "new, open, save"}});
		ImGui::TextColored(theme::vec(theme::ACCENT), "WIRE COLOURS");
		for (const auto& [color, what] : std::initializer_list<std::pair<ImU32, const char*>>{
		         {colors::ONE, "1"},
		         {colors::ZERO, "0"},
		         {colors::UNKNOWN, "unknown (X)"},
		         {colors::PARTLY, "some bits unknown"},
		         {colors::FLOATING, "nothing drives it (Z)"},
		         {colors::ERROR, "driven to two values at once"}}) {
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const float y = at.y + ImGui::GetTextLineHeight() / 2 + 1.f;
			ImGui::GetWindowDrawList()->AddLine({at.x, y}, {at.x + 26.f, y}, color, 4.f);
			ImGui::SetCursorPosX(ImGui::GetCursorPosX() + 38.f);
			ImGui::TextDisabled("%s", what);
		}
		ImGui::EndTable();
	}
	if (!shown || ImGui::IsKeyPressed(ImGuiKey_Escape)) {
		ImGui::CloseCurrentPopup();
	}
	ImGui::EndPopup();
}

} // namespace gui
