#pragma once

// The user's progress through the course: steps done per lesson, hints used, finished lessons.
// Saved as progress.json in the settings folder:
// {"format": "logicsim-progress", "version": 1,
//  "lessons": {"and-gate": {"steps": 2, "hints": 1, "completed": true}}}
#include "core/lesson.hpp"

#include <filesystem>
#include <map>
#include <string>
#include <string_view>

namespace logic {

struct LessonProgress {
	int steps = 0; // steps done (from the first one on)
	int hints = 0; // hints shown
	bool completed = false;
};

struct Progress {
	std::map<std::string, LessonProgress, std::less<>> lessons;
	bool tourSeen = false; // the app tour was shown (it opens by itself only before that)

	// The progress of a lesson (all zero when it was never started)
	LessonProgress of(std::string_view lesson) const;
	// Marks step `step` (0-based) of the lesson done, and the lesson completed after its last step
	void completeStep(const Lesson& lesson, int step);
	void hintShown(const Lesson& lesson);
	// Starts the lesson again (keeps "completed")
	void restart(const Lesson& lesson);

	// Steps done / steps, 0..1, for the progress bars
	double fraction(const Lesson& lesson) const;
	double fraction(const Course& course, const Topic& topic) const;
	double fraction(const Course& course) const;
	bool completed(const Lesson& lesson) const { return of(lesson.id).completed; }
	// Every lesson of the topic completed (false for a topic without lessons)
	bool completed(const Course& course, const Topic& topic) const;
	int completedCount(const Course& course) const;
	// The first lesson of the course, in topic order, that is not completed (nullptr: all done)
	const Lesson* next(const Course& course) const;
};

std::string saveProgress(const Progress& progress);
// A missing or broken file gives empty progress
Progress loadProgress(std::string_view text);
Progress loadProgressFile(const std::filesystem::path& path);
bool saveProgressFile(const std::filesystem::path& path, const Progress& progress, std::string& error);

// Where LogicSim keeps its settings: %APPDATA%/LogicSim on Windows, ~/Library/Application Support/
// LogicSim on macOS, $XDG_CONFIG_HOME/LogicSim or ~/.config/LogicSim elsewhere ("" if unknown)
std::filesystem::path settingsFolder();

} // namespace logic
