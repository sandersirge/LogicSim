#include "core/progress.hpp"

#include "core/json_io.hpp"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <sstream>

namespace logic {

namespace {

constexpr int PROGRESS_VERSION = 1;

int stepCount(const Lesson& lesson) {
	return static_cast<int>(lesson.steps.size());
}

std::filesystem::path fromEnvironment(const char* name) {
	const char* value = std::getenv(name);
	return value != nullptr && *value != '\0' ? std::filesystem::path(value) : std::filesystem::path{};
}

} // namespace

LessonProgress Progress::of(std::string_view lesson) const {
	auto it = lessons.find(lesson);
	return it == lessons.end() ? LessonProgress{} : it->second;
}

void Progress::completeStep(const Lesson& lesson, int step) {
	LessonProgress& p = lessons[lesson.id];
	p.steps = std::clamp(std::max(p.steps, step + 1), 0, stepCount(lesson));
	if (p.steps >= stepCount(lesson)) {
		p.completed = true;
	}
}

void Progress::hintShown(const Lesson& lesson) {
	lessons[lesson.id].hints++;
}

void Progress::restart(const Lesson& lesson) {
	auto it = lessons.find(lesson.id);
	if (it != lessons.end()) {
		it->second.steps = 0;
		it->second.hints = 0;
	}
}

double Progress::fraction(const Lesson& lesson) const {
	LessonProgress p = of(lesson.id);
	if (p.completed || stepCount(lesson) == 0) {
		return p.completed ? 1.0 : 0.0;
	}
	return std::clamp(static_cast<double>(p.steps) / stepCount(lesson), 0.0, 1.0);
}

double Progress::fraction(const Course& course, const Topic& topic) const {
	// Weighted by steps, so a long lesson counts more than a short one
	double done = 0.0, total = 0.0;
	for (int index : topic.lessons) {
		const Lesson& lesson = course.lessons[static_cast<size_t>(index)];
		done += fraction(lesson) * stepCount(lesson);
		total += stepCount(lesson);
	}
	return total > 0.0 ? done / total : 0.0;
}

double Progress::fraction(const Course& course) const {
	double done = 0.0, total = 0.0;
	for (const Lesson& lesson : course.lessons) {
		done += fraction(lesson) * stepCount(lesson);
		total += stepCount(lesson);
	}
	return total > 0.0 ? done / total : 0.0;
}

bool Progress::completed(const Course& course, const Topic& topic) const {
	return !topic.lessons.empty() && std::ranges::all_of(topic.lessons, [&](int index) {
		return completed(course.lessons[static_cast<size_t>(index)]);
	});
}

int Progress::completedCount(const Course& course) const {
	return static_cast<int>(
	    std::ranges::count_if(course.lessons, [&](const Lesson& lesson) { return completed(lesson); }));
}

const Lesson* Progress::next(const Course& course) const {
	for (const Topic& topic : course.topics) {
		for (int index : topic.lessons) {
			const Lesson& lesson = course.lessons[static_cast<size_t>(index)];
			if (!completed(lesson)) {
				return &lesson;
			}
		}
	}
	return nullptr;
}

std::string saveProgress(const Progress& progress) {
	nlohmann::json lessons = nlohmann::json::object();
	for (const auto& [id, p] : progress.lessons) {
		lessons[id] = {{"steps", p.steps}, {"hints", p.hints}, {"completed", p.completed}};
	}
	nlohmann::json j = {{"format", "logicsim-progress"},
	                    {"version", PROGRESS_VERSION},
	                    {"tour", progress.tourSeen},
	                    {"lessons", lessons}};
	return j.dump(1, '\t') + "\n";
}

Progress loadProgress(std::string_view text) {
	Progress progress;
	try {
		nlohmann::json j = nlohmann::json::parse(text);
		if (j.value("format", std::string{}) != "logicsim-progress") {
			return progress;
		}
		progress.tourSeen = j.value("tour", false);
		// Kept in a variable: a range-for over items() of a temporary would use it after it is gone
		// (before C++23's lifetime extension, which not every compiler has yet)
		const nlohmann::json lessons = j.value("lessons", nlohmann::json::object());
		for (const auto& [id, jp] : lessons.items()) {
			LessonProgress p;
			p.steps = std::max(0, jp.value("steps", 0));
			p.hints = std::max(0, jp.value("hints", 0));
			p.completed = jp.value("completed", false);
			progress.lessons[id] = p;
		}
	} catch (const nlohmann::json::exception&) {
		progress = {};
	}
	return progress;
}

Progress loadProgressFile(const std::filesystem::path& path) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		return {};
	}
	std::stringstream buffer;
	buffer << file.rdbuf();
	return loadProgress(buffer.str());
}

bool saveProgressFile(const std::filesystem::path& path, const Progress& progress, std::string& error) {
	std::error_code ec;
	std::filesystem::create_directories(path.parent_path(), ec);
	// Write a temporary file first, so a crash while saving cannot lose the old progress
	std::filesystem::path temporary = path;
	temporary += ".tmp";
	if (!saveFile(temporary, saveProgress(progress), error)) {
		return false;
	}
	std::filesystem::rename(temporary, path, ec);
	if (ec) {
		error = "Could not save the progress: " + ec.message();
		return false;
	}
	return true;
}

std::filesystem::path settingsFolder() {
#if defined(_WIN32)
	std::filesystem::path base = fromEnvironment("APPDATA");
#elif defined(__APPLE__)
	std::filesystem::path home = fromEnvironment("HOME");
	std::filesystem::path base = home.empty() ? home : home / "Library" / "Application Support";
#else
	std::filesystem::path base = fromEnvironment("XDG_CONFIG_HOME");
	if (base.empty()) {
		std::filesystem::path home = fromEnvironment("HOME");
		base = home.empty() ? home : home / ".config";
	}
#endif
	return base.empty() ? base : base / "LogicSim";
}

} // namespace logic
