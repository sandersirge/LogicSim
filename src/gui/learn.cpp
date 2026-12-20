#include "gui/learn.hpp"
#include "gui/theme.hpp"

#include <imgui-SFML.h>

#include <algorithm>
#include <cmath>
#include <format>
#include <numbers>

namespace gui {

namespace {

ImU32 doneGreen() {
	return theme::PROGRESS;
}
ImU32 ringColor() {
	return theme::BUTTON_HOVER;
}
ImVec4 muted() {
	return theme::vec(theme::MUTED);
}
ImVec4 warningColor() {
	return theme::vec(theme::WARNING);
}

// A thin progress bar with its percentage, `width` wide
void progressBar(double fraction, float width, float height = 0.f) {
	std::string text = std::format("{}%", static_cast<int>(std::lround(fraction * 100.0)));
	ImGui::ProgressBar(static_cast<float>(fraction), {width, height}, text.c_str());
}

// Moves the cursor so that `width` fits flush against the right edge of the content region
void alignRight(float width) {
	float x = ImGui::GetCursorPosX() + ImGui::GetContentRegionAvail().x - width;
	ImGui::SetCursorPosX(std::max(ImGui::GetCursorPosX(), x));
}

const char* difficultyName(int difficulty) {
	return difficulty <= 1 ? "easy" : difficulty == 2 ? "medium" : "hard";
}

} // namespace

void statusMark(float size, double fraction, bool done) {
	ImDrawList* list = ImGui::GetWindowDrawList();
	ImVec2 at = ImGui::GetCursorScreenPos();
	ImVec2 center{at.x + size / 2, at.y + size / 2};
	float r = size / 2 - 1.f;
	if (done) {
		list->AddCircleFilled(center, r, doneGreen());
		ImVec2 tick[3] = {{center.x - 0.45f * r, center.y + 0.02f * r},
		                  {center.x - 0.12f * r, center.y + 0.34f * r},
		                  {center.x + 0.47f * r, center.y - 0.33f * r}};
		list->AddPolyline(tick, 3, IM_COL32(255, 255, 255, 255), 0, std::max(1.5f, r * 0.24f));
	} else {
		list->AddCircle(center, r, ringColor(), 0, 2.f);
		if (fraction > 0.0) {
			float start = -std::numbers::pi_v<float> / 2;
			list->PathArcTo(center, r, start,
			                start + 2 * std::numbers::pi_v<float> * static_cast<float>(fraction));
			list->PathStroke(doneGreen(), 0, 2.5f);
		}
	}
	ImGui::Dummy({size, size});
}

void difficultyDots(int difficulty) {
	ImDrawList* list = ImGui::GetWindowDrawList();
	float h = ImGui::GetTextLineHeight();
	ImVec2 at = ImGui::GetCursorScreenPos();
	for (int i = 0; i < 3; i++) {
		ImVec2 c{at.x + 5.f + static_cast<float>(i) * 11.f, at.y + h / 2};
		if (i < difficulty) {
			list->AddCircleFilled(c, 3.6f, theme::ACCENT);
		} else {
			list->AddCircle(c, 3.6f, ringColor(), 0, 1.5f);
		}
	}
	ImGui::Dummy({34.f, h});
	ImGui::SetItemTooltip("Difficulty: %s", difficultyName(difficulty));
}

Learn::Learn(const std::filesystem::path& lessonsFolder, std::filesystem::path progressFile)
    : course_(logic::loadCourse(lessonsFolder)), progressFile_(std::move(progressFile)) {
	if (!progressFile_.empty()) {
		progress_ = logic::loadProgressFile(progressFile_);
	}
}

std::string Learn::saveProgress() {
	if (progressFile_.empty()) {
		return {};
	}
	std::string error;
	logic::saveProgressFile(progressFile_, progress_, error);
	return error;
}

std::string Learn::lessonRow(const logic::Lesson& lesson) {
	std::string chosen;
	ImGui::PushID(lesson.id.c_str());
	double fraction = progress_.fraction(lesson);
	bool done = progress_.completed(lesson);
	logic::LessonProgress state = progress_.of(lesson.id);

	statusMark(22.f, fraction, done);
	ImGui::SameLine();
	const float right = 110.f + 96.f + ImGui::GetStyle().ItemSpacing.x;
	ImGui::BeginGroup();
	ImGui::TextUnformatted(lesson.title.c_str());
	ImGui::SameLine();
	difficultyDots(lesson.difficulty);
	ImGui::PushStyleColor(ImGuiCol_Text, muted());
	ImGui::PushTextWrapPos(ImGui::GetCursorPosX() +
	                       std::max(120.f, ImGui::GetContentRegionAvail().x - right - 12.f));
	ImGui::TextWrapped("%s", lesson.summary.c_str());
	ImGui::PopTextWrapPos();
	ImGui::PopStyleColor();
	ImGui::EndGroup();
	float rowTop = ImGui::GetItemRectMin().y;

	// Progress and the button on the right, at the top of the row
	ImGui::SameLine();
	ImGui::SetCursorScreenPos({ImGui::GetCursorScreenPos().x, rowTop + 1.f});
	alignRight(right);
	progressBar(fraction, 110.f, ImGui::GetFrameHeight());
	ImGui::SameLine();
	const char* label = done ? "Review" : state.steps > 0 ? "Continue" : "Start";
	if (theme::button(label, {96.f, 0.f}, done ? theme::Style::Plain : theme::Style::Go)) {
		chosen = lesson.id;
	}
	ImGui::SetItemTooltip(
	    "%d of %zu steps done%s", state.steps, lesson.steps.size(),
	    state.hints > 0 ? std::format(", {} hint{} used", state.hints, state.hints == 1 ? "" : "s").c_str()
	                    : "");
	ImGui::Dummy({0.f, 4.f});
	ImGui::PopID();
	return chosen;
}

std::string Learn::topicRow(int number, const logic::Topic& topic) {
	std::string chosen;
	ImGui::PushID(topic.id.c_str());
	bool empty = topic.lessons.empty();
	double fraction = progress_.fraction(course_, topic);
	bool done = progress_.completed(course_, topic);
	// The topic with the next lesson starts open
	const logic::Lesson* next = progress_.next(course_);
	bool holdsNext = next != nullptr && std::ranges::any_of(topic.lessons, [&](int index) {
		                 return &course_.lessons[static_cast<size_t>(index)] == next;
	                 });
	ImGui::SetNextItemOpen(holdsNext, ImGuiCond_Appearing);
	ImGuiTreeNodeFlags flags = ImGuiTreeNodeFlags_SpanAvailWidth | ImGuiTreeNodeFlags_FramePadding;
	if (empty) {
		flags |= ImGuiTreeNodeFlags_Leaf | ImGuiTreeNodeFlags_NoTreePushOnOpen;
	}
	bool open = ImGui::TreeNodeEx("##topic", flags);
	ImGui::SameLine();
	statusMark(ImGui::GetFrameHeight() - 2.f, fraction, done);
	ImGui::SameLine();
	ImGui::AlignTextToFramePadding();
	ImGui::Text("%d. %s", number, topic.title.c_str());
	ImGui::SameLine();
	if (empty) {
		const char* soon = "Coming soon";
		alignRight(ImGui::CalcTextSize(soon).x);
		ImGui::TextDisabled("%s", soon);
	} else {
		alignRight(140.f);
		progressBar(fraction, 140.f, ImGui::GetFrameHeight() - 6.f);
	}
	if (open && !empty) {
		ImGui::PushStyleColor(ImGuiCol_Text, muted());
		ImGui::TextWrapped("%s", topic.description.c_str());
		ImGui::PopStyleColor();
		ImGui::Spacing();
		for (int index : topic.lessons) {
			std::string id = lessonRow(course_.lessons[static_cast<size_t>(index)]);
			if (!id.empty()) {
				chosen = id;
			}
		}
		ImGui::TreePop();
	} else if (empty) {
		ImGui::PushStyleColor(ImGuiCol_Text, muted());
		ImGui::Indent();
		ImGui::TextWrapped("%s", topic.description.c_str());
		ImGui::Unindent();
		ImGui::PopStyleColor();
	}
	ImGui::Spacing();
	ImGui::PopID();
	return chosen;
}

std::string Learn::draw(const sf::Texture* logo) {
	if (opening_) {
		ImGui::OpenPopup("Learn");
		opening_ = false;
		confirmReset_ = false;
	}
	ImVec2 viewport = ImGui::GetMainViewport()->Size;
	ImGui::SetNextWindowSize({std::min(860.f, viewport.x - 60.f), std::min(680.f, viewport.y - 60.f)},
	                         ImGuiCond_Appearing);
	ImGui::SetNextWindowPos(ImGui::GetMainViewport()->GetCenter(), ImGuiCond_Appearing, {0.5f, 0.5f});
	theme::FadeIn fade("Learn");
	if (!ImGui::BeginPopupModal("Learn", nullptr, ImGuiWindowFlags_NoSavedSettings)) {
		return {};
	}
	std::string chosen;

	// Header: logo, title, overall progress and the next lesson
	if (logo != nullptr) {
		ImGui::Image(*logo, sf::Vector2f{72.f, 72.f});
		ImGui::SameLine();
	}
	ImGui::BeginGroup();
	ImGui::SetWindowFontScale(1.35f);
	ImGui::TextUnformatted("Learn digital logic");
	ImGui::SetWindowFontScale(1.f);
	int total = static_cast<int>(course_.lessons.size());
	int finished = progress_.completedCount(course_);
	ImGui::TextDisabled(
	    "From a single switch to a tiny computer, one step at a time. %d of %d lessons finished.", finished,
	    total);
	progressBar(progress_.fraction(course_), std::max(200.f, ImGui::GetContentRegionAvail().x - 250.f));
	ImGui::SameLine();
	if (const logic::Lesson* next = progress_.next(course_)) {
		std::string label =
		    progress_.of(next->id).steps > 0 || finished > 0 ? "Continue" : "Start the course";
		if (theme::button(label.c_str(), {-1.f, 0.f}, theme::Style::Go)) {
			chosen = next->id;
		}
		ImGui::SetItemTooltip("Next: %s", next->title.c_str());
	} else if (total > 0) {
		ImGui::TextColored(theme::vec(theme::GOOD), "Course finished!");
	}
	ImGui::EndGroup();

	for (const std::string& warning : course_.warnings) {
		ImGui::TextColored(warningColor(), "%s", warning.c_str());
	}
	ImGui::Separator();

	// The topics
	float footer = ImGui::GetFrameHeightWithSpacing() + ImGui::GetStyle().ItemSpacing.y + 4.f;
	ImGui::BeginChild("topics", {0.f, -footer});
	for (size_t i = 0; i < course_.topics.size(); i++) {
		std::string id = topicRow(static_cast<int>(i) + 1, course_.topics[i]);
		if (!id.empty()) {
			chosen = id;
		}
	}
	ImGui::EndChild();
	ImGui::Separator();

	// Footer: reset progress (after asking), close
	if (!confirmReset_) {
		ImGui::BeginDisabled(progress_.lessons.empty());
		if (theme::button("Reset progress")) {
			confirmReset_ = true;
		}
		ImGui::EndDisabled();
	} else {
		ImGui::AlignTextToFramePadding();
		ImGui::TextColored(warningColor(), "Forget which lessons you have done?");
		ImGui::SameLine();
		if (theme::button("Yes, reset")) {
			bool tour = progress_.tourSeen; // resetting the lessons does not bring the tour back
			progress_ = {};
			progress_.tourSeen = tour;
			saveError_ = saveProgress();
			confirmReset_ = false;
		}
		ImGui::SameLine();
		if (theme::button("No")) {
			confirmReset_ = false;
		}
	}
	if (!saveError_.empty()) {
		ImGui::SameLine();
		ImGui::TextColored(warningColor(), "%s", saveError_.c_str());
	}
	ImGui::SameLine();
	alignRight(110.f);
	if (theme::button("Close", {110.f, 0.f}) || (ImGui::IsKeyPressed(ImGuiKey_Escape) && !confirmReset_)) {
		ImGui::CloseCurrentPopup();
	}
	if (!chosen.empty()) {
		ImGui::CloseCurrentPopup();
	}
	ImGui::EndPopup();
	return chosen;
}

} // namespace gui
