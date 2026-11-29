#pragma once

// The panel of the lesson being done: the current step's explanation, Check (with what is still
// wrong), hints that get more specific, "Show me", Back / Next, and a "Lesson complete" screen at
// the end. Steps are also checked quietly whenever the circuit changes, so a finished step is
// noticed without pressing Check. Progress goes to the Learn window's progress file.
#include "core/circuit.hpp"
#include "core/lesson.hpp"
#include "gui/learn.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace gui {

class LessonPanel {
public:
	enum class Action {
		None,
		ShowSolution, // put solution() on the canvas
		StartOver,    // put the lesson's start circuit back (the panel starts again from step 1)
		NextLesson,   // start nextLesson()
		OpenCourse,   // open the Learn window
		Close,        // leave the lesson (the circuit stays)
	};

	// Starts at step `step`; the steps before it count as done (a lesson continued)
	LessonPanel(const logic::Lesson& lesson, int step);

	const logic::Lesson& lesson() const { return lesson_; }
	int step() const { return step_; }
	bool finished() const { return finished_; }
	// The circuit "Show me" puts on the canvas for the current step
	const logic::Document* solution() const;
	// After NextLesson: the lesson to start
	const std::string& nextLesson() const { return nextLesson_; }

	// Checks the current step again (quietly) when the circuit was recompiled
	void update(const logic::Document& document, std::uint64_t revision, Learn& learn);
	// Draws into the current ImGui window; returns what the app should do
	Action draw(const logic::Document& document, Learn& learn);

	// Where a lesson continues: the first step not done (step 0 when it was finished before), and
	// the circuit to start that step with (the latest solution before it, or the start circuit)
	static int resumeStep(const logic::Lesson& lesson, const logic::LessonProgress& progress);
	static const logic::Document& resumeCircuit(const logic::Lesson& lesson, int step);

private:
	bool hasCheck() const;
	void passed(Learn& learn);
	void runCheck(const logic::Document& document, Learn& learn);
	Action drawFinished(Learn& learn);

	const logic::Lesson& lesson_;
	int step_ = 0;
	std::vector<bool> done_;      // each step done in this session (or before, when continued)
	std::vector<int> hintsShown_; // per step
	std::string message_;         // what Check found wrong ("" = nothing to say)
	std::uint64_t checkedRevision_ = 0;
	bool finished_ = false;
	std::string nextLesson_;
};

// Lesson text: paragraphs separated by blank lines; a paragraph whose lines start with '|' is a
// table (the first row is the header, a |---| row is skipped)
void lessonText(const std::string& text);

} // namespace gui
