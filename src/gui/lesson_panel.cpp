#include "gui/lesson_panel.hpp"

#include <imgui.h>

#include <algorithm>
#include <cctype>
#include <format>
#include <sstream>

namespace gui {

namespace {

constexpr ImVec4 MUTED{0.60f, 0.64f, 0.73f, 1.f};
constexpr ImVec4 ACCENT{0.47f, 0.64f, 1.f, 1.f};
constexpr ImVec4 GOOD{0.35f, 0.85f, 0.50f, 1.f};
constexpr ImVec4 WARNING{0.96f, 0.72f, 0.38f, 1.f};

std::string trim(std::string s) {
	auto space = [](unsigned char ch) { return std::isspace(ch) != 0; };
	while (!s.empty() && space(static_cast<unsigned char>(s.back()))) {
		s.pop_back();
	}
	size_t start = 0;
	while (start < s.size() && space(static_cast<unsigned char>(s[start]))) {
		start++;
	}
	return s.substr(start);
}

std::vector<std::string> lines(const std::string& text) {
	std::vector<std::string> result;
	std::stringstream in(text);
	std::string line;
	while (std::getline(in, line)) {
		if (!line.empty() && line.back() == '\r') {
			line.pop_back();
		}
		result.push_back(line);
	}
	return result;
}

// "| a | b |" -> {"a", "b"}
std::vector<std::string> cells(const std::string& line) {
	std::vector<std::string> result;
	std::string current;
	std::string row = trim(line);
	for (size_t i = 1; i < row.size(); i++) {
		if (row[i] == '|') {
			result.push_back(trim(current));
			current.clear();
		} else {
			current += row[i];
		}
	}
	if (!trim(current).empty()) {
		result.push_back(trim(current));
	}
	return result;
}

bool separatorRow(const std::string& line) {
	return std::ranges::all_of(line,
	                           [](char ch) { return ch == '|' || ch == '-' || ch == ':' || ch == ' '; });
}

void table(const std::vector<std::string>& rows, int id) {
	std::vector<std::vector<std::string>> data;
	for (const std::string& row : rows) {
		if (!separatorRow(row)) {
			data.push_back(cells(row));
		}
	}
	if (data.empty() || data[0].empty()) {
		return;
	}
	int columns = static_cast<int>(data[0].size());
	ImGuiTableFlags flags = ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg | ImGuiTableFlags_SizingFixedFit;
	if (!ImGui::BeginTable(std::format("table{}", id).c_str(), columns, flags)) {
		return;
	}
	for (const std::string& header : data[0]) {
		ImGui::TableSetupColumn(header.c_str());
	}
	ImGui::TableHeadersRow();
	for (size_t r = 1; r < data.size(); r++) {
		ImGui::TableNextRow();
		for (int c = 0; c < columns; c++) {
			ImGui::TableSetColumnIndex(c);
			if (static_cast<size_t>(c) < data[r].size()) {
				ImGui::TextUnformatted(data[r][static_cast<size_t>(c)].c_str());
			}
		}
	}
	ImGui::EndTable();
}

// A tinted box with wrapped text (hints)
void card(const std::string& text, ImVec4 tint) {
	ImGui::PushStyleColor(ImGuiCol_ChildBg, ImVec4{tint.x * 0.25f, tint.y * 0.25f, tint.z * 0.25f, 0.6f});
	ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, {10.f, 8.f});
	ImGui::PushStyleVar(ImGuiStyleVar_ChildRounding, 6.f);
	ImGui::BeginChild(ImGui::GetID(text.c_str()), {0.f, 0.f},
	                  ImGuiChildFlags_AutoResizeY | ImGuiChildFlags_AlwaysUseWindowPadding);
	ImGui::TextWrapped("%s", text.c_str());
	ImGui::EndChild();
	ImGui::PopStyleVar(2);
	ImGui::PopStyleColor();
}

bool coloredButton(const char* label, ImVec4 color, ImVec2 size = {0.f, 0.f}) {
	ImGui::PushStyleColor(ImGuiCol_Button, color);
	ImGui::PushStyleColor(ImGuiCol_ButtonHovered,
	                      ImVec4{color.x * 1.2f, color.y * 1.2f, color.z * 1.2f, 1.f});
	ImGui::PushStyleColor(ImGuiCol_ButtonActive, ImVec4{color.x * 1.4f, color.y * 1.4f, color.z * 1.4f, 1.f});
	bool clicked = ImGui::Button(label, size);
	ImGui::PopStyleColor(3);
	return clicked;
}

constexpr ImVec4 GREEN_BUTTON{0.20f, 0.45f, 0.28f, 1.f};

} // namespace

void lessonText(const std::string& text) {
	std::vector<std::string> all = lines(text);
	std::vector<std::string> paragraph;
	int tables = 0;
	auto flush = [&] {
		if (paragraph.empty()) {
			return;
		}
		bool isTable =
		    std::ranges::all_of(paragraph, [](const std::string& l) { return trim(l).starts_with("|"); });
		if (isTable) {
			table(paragraph, tables++);
		} else {
			std::string joined;
			for (const std::string& l : paragraph) {
				joined += (joined.empty() ? "" : "\n") + l;
			}
			ImGui::TextWrapped("%s", joined.c_str());
		}
		ImGui::Spacing();
		paragraph.clear();
	};
	for (const std::string& line : all) {
		if (trim(line).empty()) {
			flush();
		} else {
			paragraph.push_back(line);
		}
	}
	flush();
}

LessonPanel::LessonPanel(const logic::Lesson& lesson, int step)
    : lesson_(lesson), done_(lesson.steps.size(), false), hintsShown_(lesson.steps.size(), 0) {
	step_ = std::clamp(step, 0, static_cast<int>(lesson.steps.size()) - 1);
	for (int i = 0; i < step_; i++) {
		done_[static_cast<size_t>(i)] = true;
	}
}

int LessonPanel::resumeStep(const logic::Lesson& lesson, const logic::LessonProgress& progress) {
	if (progress.completed) {
		return 0;
	}
	return std::clamp(progress.steps, 0, static_cast<int>(lesson.steps.size()) - 1);
}

const logic::Document& LessonPanel::resumeCircuit(const logic::Lesson& lesson, int step) {
	for (int i = std::min(step, static_cast<int>(lesson.steps.size())) - 1; i >= 0; i--) {
		if (lesson.steps[static_cast<size_t>(i)].solution) {
			return *lesson.steps[static_cast<size_t>(i)].solution;
		}
	}
	return lesson.start;
}

const logic::Document* LessonPanel::solution() const {
	// The current step's solution, or the latest one before it
	for (int i = step_; i >= 0; i--) {
		if (lesson_.steps[static_cast<size_t>(i)].solution) {
			return &*lesson_.steps[static_cast<size_t>(i)].solution;
		}
	}
	return nullptr;
}

bool LessonPanel::hasCheck() const {
	return lesson_.steps[static_cast<size_t>(step_)].check.type != logic::Check::Type::None;
}

void LessonPanel::passed(Learn& learn) {
	done_[static_cast<size_t>(step_)] = true;
	message_.clear();
	learn.progress().completeStep(lesson_, step_);
	learn.saveProgress();
}

void LessonPanel::runCheck(const logic::Document& document, Learn& learn) {
	logic::CheckResult result = logic::runCheck(lesson_.steps[static_cast<size_t>(step_)].check, document);
	if (result.passed) {
		passed(learn);
	} else {
		message_ = result.message;
	}
}

void LessonPanel::update(const logic::Document& document, std::uint64_t revision, Learn& learn) {
	if (revision == checkedRevision_ || finished_) {
		return;
	}
	checkedRevision_ = revision;
	if (!hasCheck() || done_[static_cast<size_t>(step_)]) {
		return;
	}
	// Quietly: a finished step is noticed, but what is still wrong is only said after Check
	logic::CheckResult result = logic::runCheck(lesson_.steps[static_cast<size_t>(step_)].check, document);
	if (result.passed) {
		passed(learn);
	} else if (!message_.empty()) {
		message_ = result.message; // keep an earlier message up to date
	}
}

LessonPanel::Action LessonPanel::drawFinished(Learn& learn) {
	Action action = Action::None;
	ImGui::Dummy({0.f, 10.f});
	float size = 56.f;
	ImGui::SetCursorPosX((ImGui::GetContentRegionAvail().x - size) / 2 + ImGui::GetCursorPosX());
	statusMark(size, 1.0, true);
	ImGui::Spacing();
	auto centered = [](const std::string& text, ImVec4 color) {
		float width = ImGui::CalcTextSize(text.c_str()).x;
		ImGui::SetCursorPosX(ImGui::GetCursorPosX() +
		                     std::max(0.f, (ImGui::GetContentRegionAvail().x - width) / 2));
		ImGui::TextColored(color, "%s", text.c_str());
	};
	ImGui::SetWindowFontScale(1.25f);
	centered("Lesson complete!", GOOD);
	ImGui::SetWindowFontScale(1.f);
	int hints = learn.progress().of(lesson_.id).hints;
	centered(hints == 0 ? "Without any hints." : std::format("With {} hint{}.", hints, hints == 1 ? "" : "s"),
	         MUTED);
	ImGui::Dummy({0.f, 10.f});

	const logic::Lesson* next = learn.progress().next(learn.course());
	if (next != nullptr) {
		std::string label = "Next lesson: " + next->title;
		if (coloredButton(label.c_str(), GREEN_BUTTON, {-1.f, 0.f})) {
			nextLesson_ = next->id;
			action = Action::NextLesson;
		}
	} else {
		centered("You have finished every lesson there is so far.", GOOD);
	}
	if (ImGui::Button("Back to the course", {-1.f, 0.f})) {
		action = Action::OpenCourse;
	}
	if (ImGui::Button("Look at the steps again", {-1.f, 0.f})) {
		finished_ = false;
		step_ = 0;
	}
	return action;
}

LessonPanel::Action LessonPanel::draw(const logic::Document& document, Learn& learn) {
	Action action = Action::None;
	int count = static_cast<int>(lesson_.steps.size());

	// Header: the lesson, a close button, the steps done
	ImGui::TextDisabled("LESSON");
	ImGui::SameLine();
	float closeWidth = ImGui::CalcTextSize("Leave").x + ImGui::GetStyle().FramePadding.x * 2;
	ImGui::SetCursorPosX(ImGui::GetCursorPosX() +
	                     std::max(0.f, ImGui::GetContentRegionAvail().x - closeWidth));
	if (ImGui::SmallButton("Leave")) {
		action = Action::Close;
	}
	ImGui::SetItemTooltip("Leave the lesson (the circuit stays on the canvas)");
	ImGui::SetWindowFontScale(1.2f);
	ImGui::TextWrapped("%s", lesson_.title.c_str());
	ImGui::SetWindowFontScale(1.f);
	int doneCount = static_cast<int>(std::ranges::count(done_, true));
	std::string overlay = std::format("{} of {} steps done", doneCount, count);
	ImGui::PushStyleColor(ImGuiCol_PlotHistogram, ImVec4{0.22f, 0.69f, 0.36f, 1.f});
	ImGui::ProgressBar(static_cast<float>(doneCount) / static_cast<float>(count), {-1.f, 0.f},
	                   overlay.c_str());
	ImGui::PopStyleColor();
	ImGui::Separator();

	if (finished_) {
		Action finished = drawFinished(learn);
		return finished != Action::None ? finished : action;
	}

	const logic::LessonStep& step = lesson_.steps[static_cast<size_t>(step_)];
	bool done = done_[static_cast<size_t>(step_)];

	// The step
	ImGui::TextColored(ACCENT, "Step %d of %d%s%s", step_ + 1, count, step.title.empty() ? "" : ": ",
	                   step.title.c_str());
	ImGui::Spacing();
	lessonText(step.text);

	// What Check says
	if (hasCheck()) {
		if (done) {
			statusMark(ImGui::GetTextLineHeight() + 2.f, 1.0, true);
			ImGui::SameLine();
			ImGui::TextColored(GOOD, "Correct!");
		} else if (!message_.empty()) {
			ImGui::TextColored(WARNING, "Not yet:");
			ImGui::PushStyleColor(ImGuiCol_Text, WARNING);
			ImGui::TextWrapped("%s", message_.c_str());
			ImGui::PopStyleColor();
		}
		ImGui::Spacing();
	}

	// Back, Check, Next
	float width = (ImGui::GetContentRegionAvail().x - 2 * ImGui::GetStyle().ItemSpacing.x) / 3;
	ImGui::BeginDisabled(step_ == 0);
	if (ImGui::Button("Back", {width, 0.f})) {
		step_--;
		message_.clear();
	}
	ImGui::EndDisabled();
	ImGui::SameLine();
	if (hasCheck() && !done) {
		if (coloredButton("Check", ImVec4{0.27f, 0.36f, 0.58f, 1.f}, {width, 0.f})) {
			runCheck(document, learn);
		}
		ImGui::SetItemTooltip("Test the circuit against this step");
	} else {
		ImGui::Dummy({width, ImGui::GetFrameHeight()});
	}
	ImGui::SameLine();
	bool last = step_ == count - 1;
	bool canGoOn = done || !hasCheck();
	ImGui::BeginDisabled(!canGoOn);
	if (coloredButton(last ? "Finish" : "Next", canGoOn ? GREEN_BUTTON : ImVec4{0.20f, 0.23f, 0.30f, 1.f},
	                  {width, 0.f})) {
		if (!hasCheck() && !done) {
			passed(learn); // a step that is only read is done once read
		}
		message_.clear();
		if (last) {
			finished_ = true;
		} else {
			step_++;
			checkedRevision_ = 0; // check the next step against the circuit as it is
		}
	}
	ImGui::EndDisabled();
	if (!canGoOn) {
		ImGui::SetItemTooltip("Finish this step first (Check says what is missing)");
	}

	// Hints and "Show me"
	if (hasCheck() && !done) {
		ImGui::Spacing();
		int shown = hintsShown_[static_cast<size_t>(step_)];
		int total = static_cast<int>(step.hints.size());
		for (int i = 0; i < shown && i < total; i++) {
			card(std::format("Hint {}: {}", i + 1, step.hints[static_cast<size_t>(i)]), ACCENT);
		}
		if (shown < total) {
			std::string label = std::format("Show a hint ({} of {})", shown + 1, total);
			if (ImGui::Button(label.c_str(), {-1.f, 0.f})) {
				hintsShown_[static_cast<size_t>(step_)]++;
				learn.progress().hintShown(lesson_);
				learn.saveProgress();
			}
		} else if (solution() != nullptr) {
			if (ImGui::Button("Show me", {-1.f, 0.f})) {
				learn.progress().hintShown(lesson_);
				learn.saveProgress();
				action = Action::ShowSolution;
			}
			ImGui::SetItemTooltip("Put the answer of this step on the canvas (Ctrl+Z takes it back)");
		}
	}

	// Start over, the course
	ImGui::Spacing();
	ImGui::Separator();
	if (ImGui::SmallButton("Start over")) {
		action = Action::StartOver;
	}
	ImGui::SetItemTooltip("Put the lesson's first circuit back and begin at step 1 (Ctrl+Z takes it back)");
	ImGui::SameLine();
	if (ImGui::SmallButton("Course")) {
		action = Action::OpenCourse;
	}
	ImGui::SetItemTooltip("All lessons and your progress  (F1)");
	return action;
}

} // namespace gui
