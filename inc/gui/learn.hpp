#pragma once

// The Learn window: the course's topics and lessons with their difficulty, progress bars and a
// tick in a green circle for each finished lesson and topic. Owns the course (loaded from the
// lessons folder) and the user's progress (saved in the settings folder).
#include "core/lesson.hpp"
#include "core/progress.hpp"

#include <SFML/Graphics/Texture.hpp>
#include <imgui.h>

#include <filesystem>
#include <string>

namespace gui {

class Learn {
public:
	// progressFile empty: progress is kept for this session only
	Learn(const std::filesystem::path& lessonsFolder, std::filesystem::path progressFile);

	void open() { opening_ = true; }
	// Draws the window while it is open. Returns the id of the lesson the user chose to start (and
	// closes the window), or "".
	std::string draw(const sf::Texture* logo);

	const logic::Course& course() const { return course_; }
	logic::Progress& progress() { return progress_; }
	const logic::Progress& progress() const { return progress_; }
	// Writes the progress file; returns an error message or ""
	std::string saveProgress();

private:
	// One topic: its header row (and its lessons when expanded)
	std::string topicRow(int number, const logic::Topic& topic);
	std::string lessonRow(const logic::Lesson& lesson);

	logic::Course course_;
	logic::Progress progress_;
	std::filesystem::path progressFile_;
	bool opening_ = false;
	bool confirmReset_ = false;
	std::string saveError_;
};

// A round status mark: a tick in a green circle when done, else a ring that fills up with the
// fraction done. Takes up size x size at the cursor.
void statusMark(float size, double fraction, bool done);
// 1..3 dots, filled up to the difficulty
void difficultyDots(int difficulty);

} // namespace gui
