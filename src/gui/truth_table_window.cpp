#include "gui/truth_table_window.hpp"
#include "gui/theme.hpp"

#include <imgui.h>

#include <format>

namespace gui {

namespace {

ImVec4 muted() {
	return theme::vec(theme::MUTED);
}
ImVec4 warning() {
	return theme::vec(theme::WARNING);
}
ImVec4 errorRed() {
	return theme::vec(theme::DANGER);
}
ImVec4 one() {
	return theme::vec(theme::GOOD);
}

} // namespace

void TruthTableWindow::open(const logic::Circuit& circuit, const logic::Library& library,
                            std::span<const int> selection, std::string what) {
	table_ = logic::truthTable(circuit, library, selection);
	expressions_ = logic::expressions(table_);
	what_ = std::move(what);
	open_ = true;
	focus_ = true;
	copied_.clear();
}

bool TruthTableWindow::draw() {
	if (!open_) {
		return false;
	}
	const ImGuiViewport* viewport = ImGui::GetMainViewport();
	ImGui::SetNextWindowPos(viewport->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	ImGui::SetNextWindowSize({600.f, 560.f}, ImGuiCond_Appearing);
	if (focus_) {
		ImGui::SetNextWindowFocus();
		focus_ = false;
	}
	bool again = false;
	if (!ImGui::Begin("Truth table", &open_,
	                  ImGuiWindowFlags_NoCollapse | ImGuiWindowFlags_NoSavedSettings)) {
		ImGui::End();
		return false;
	}
	ImGui::Text("Truth table of %s", what_.c_str());
	if (!table_.error.empty()) {
		ImGui::Spacing();
		ImGui::PushStyleColor(ImGuiCol_Text, errorRed());
		ImGui::TextWrapped("%s", table_.error.c_str());
		ImGui::PopStyleColor();
		ImGui::Spacing();
		again = theme::button("Make it again");
		ImGui::SetItemTooltip("After changing the circuit");
		ImGui::End();
		return again;
	}
	auto count = [](size_t n, const char* word) {
		return std::format("{} {}{}", n, word, n == 1 ? "" : "s");
	};
	std::string summary =
	    std::format("{} ({}), {}, {}", count(table_.inputs.size(), "input"),
	                count(static_cast<size_t>(table_.inputBits()), "bit"),
	                count(table_.outputs.size(), "output"), count(table_.rows.size(), "row"));
	ImGui::TextDisabled("%s", summary.c_str());
	if (table_.sequential) {
		ImGui::PushStyleColor(ImGuiCol_Text, warning());
		ImGui::TextWrapped(
		    "The circuit stores values (flip-flops, latches, memory or a clock): an output can depend "
		    "on the rows before it, which were made in this order.");
		ImGui::PopStyleColor();
	}

	// Options and copying
	int base = static_cast<int>(base_);
	ImGui::RadioButton("Binary", &base, 0);
	ImGui::SameLine();
	ImGui::RadioButton("Hex", &base, 1);
	ImGui::SameLine();
	ImGui::RadioButton("Decimal", &base, 2);
	base_ = static_cast<logic::TableBase>(base);
	ImGui::SameLine(0.f, 20.f);
	ImGui::Checkbox("Highlight rows with a 1", &highlight_);
	auto copy = [&](const char* label, logic::TableFormat format, const char* name) {
		if (theme::button(label)) {
			ImGui::SetClipboardText(logic::formatTable(table_, format, base_).c_str());
			copied_ = std::format("Copied as {}", name);
		}
	};
	copy("Copy as text", logic::TableFormat::Text, "text");
	ImGui::SameLine();
	copy("Copy as Markdown", logic::TableFormat::Markdown, "Markdown");
	ImGui::SameLine();
	copy("Copy as CSV", logic::TableFormat::Csv, "CSV");
	ImGui::SameLine();
	again = theme::button("Make it again");
	ImGui::SetItemTooltip("After changing the circuit");
	if (!copied_.empty()) {
		ImGui::SameLine();
		ImGui::TextDisabled("%s", copied_.c_str());
	}

	// The table: only the visible rows are drawn (there can be 65 536)
	float below = expressions_.empty()
	                  ? 0.f
	                  : ImGui::GetTextLineHeightWithSpacing() *
	                        (2.5f + static_cast<float>(std::min<size_t>(expressions_.size(), 6)));
	int columns = static_cast<int>(table_.inputs.size() + table_.outputs.size());
	ImGuiTableFlags flags = ImGuiTableFlags_ScrollY | ImGuiTableFlags_ScrollX | ImGuiTableFlags_RowBg |
	                        ImGuiTableFlags_BordersInnerV | ImGuiTableFlags_SizingFixedFit;
	if (columns <= 64 && ImGui::BeginTable("table", columns, flags, {0.f, -below})) {
		ImGui::TableSetupScrollFreeze(0, 1);
		for (const logic::TruthColumn& c : table_.inputs) {
			ImGui::TableSetupColumn(c.name.c_str());
		}
		for (const logic::TruthColumn& c : table_.outputs) {
			ImGui::TableSetupColumn(c.name.c_str());
		}
		ImGui::TableNextRow(ImGuiTableRowFlags_Headers);
		for (int i = 0; i < columns; i++) {
			ImGui::TableSetColumnIndex(i);
			bool input = i < static_cast<int>(table_.inputs.size());
			if (input) {
				ImGui::PushStyleColor(ImGuiCol_Text, muted());
			}
			ImGui::TableHeader(ImGui::TableGetColumnName(i));
			if (input) {
				ImGui::PopStyleColor();
			}
			ImGui::SetItemTooltip(input ? "An input" : "An output");
		}
		ImGuiListClipper clipper;
		clipper.Begin(static_cast<int>(table_.rows.size()));
		while (clipper.Step()) {
			for (int r = clipper.DisplayStart; r < clipper.DisplayEnd; r++) {
				const logic::TruthRow& row = table_.rows[static_cast<size_t>(r)];
				ImGui::TableNextRow();
				bool lit = false;
				for (logic::Value v : row.outputs) {
					lit = lit || (v.fullyKnown() && v.bits != 0);
				}
				if (highlight_ && lit && row.settled) {
					ImGui::TableSetBgColor(ImGuiTableBgTarget_RowBg1, IM_COL32(60, 140, 90, 70));
				}
				int col = 0;
				for (size_t i = 0; i < row.inputs.size(); i++) {
					ImGui::TableSetColumnIndex(col++);
					std::string text =
					    logic::cellText(logic::Value::of(row.inputs[i], table_.inputs[i].width), base_);
					ImGui::TextColored(muted(), "%s", text.c_str());
				}
				for (logic::Value v : row.outputs) {
					ImGui::TableSetColumnIndex(col++);
					if (!row.settled) {
						ImGui::TextColored(warning(), "~");
						ImGui::SetItemTooltip("Does not settle: the circuit oscillates with these inputs");
					} else {
						std::string text = logic::cellText(v, base_);
						if (v.fullyKnown() && v.bits != 0) {
							ImGui::TextColored(one(), "%s", text.c_str());
						} else {
							ImGui::TextUnformatted(text.c_str());
						}
					}
				}
			}
		}
		ImGui::EndTable();
	} else if (columns > 64) {
		ImGui::TextWrapped("Too many columns to show (%d); copy the table instead.", columns);
	}

	if (!expressions_.empty()) {
		ImGui::Spacing();
		ImGui::TextDisabled("Simplest expressions (' is NOT, · is AND, + is OR):");
		ImGui::SameLine();
		if (ImGui::SmallButton("Copy")) {
			std::string text;
			for (const std::string& e : expressions_) {
				text += e + "\n";
			}
			ImGui::SetClipboardText(text.c_str());
			copied_ = "Copied the expressions";
		}
		ImGui::BeginChild("expressions", {0.f, 0.f});
		for (const std::string& e : expressions_) {
			ImGui::TextUnformatted(e.c_str());
		}
		ImGui::EndChild();
	}
	ImGui::End();
	return again;
}

} // namespace gui
