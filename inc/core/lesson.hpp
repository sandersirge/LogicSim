#pragma once

// Lessons of the learning mode: a starting circuit and steps, each with an explanation, a check
// the user's circuit must pass, hints and a solution. Checks look at the circuit (an AND gate is
// placed, A is wired to Y) or run it (a truth table, a clock-by-clock sequence). No GUI here: the
// Learn window (milestone 7) shows lessons, and lessons_test runs every solution through its checks.
//
// A lesson file (lessons/<id>.json):
// {
//   "format": "logicsim-lesson", "version": 1,
//   "id": "and-gate", "title": "The AND gate", "difficulty": 1, "summary": "...",
//   "start": {"circuit": {...}, "chips": {...}},          as in a circuit file
//   "locked": [1, 2, 3],                                   ids of parts the user cannot move or delete
//   "steps": [
//     {"title": "...", "text": "...", "hints": ["...", "..."],
//      "check": {...}, "solution": {"circuit": {...}}}     the circuit after this step
//   ]
// }
// Checks ("check"; leave it out for a step that is only read):
//   {"type": "has", "kind": "and", "label": "", "count": 1}       at least count such parts
//   {"type": "has", "kind": "xor", "max": 0}                      at most max ("build it without")
//   {"type": "connected", "from": {"label": "A"}, "to": {"label": "Y"}}
//       a part's pins share a wire; "pin" in a selector picks one pin by name
//   {"type": "truth_table", "inputs": ["A", "B"], "outputs": ["Y"],
//    "rows": [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1]]}         inputs, then outputs
//   {"type": "sequence", "inputs": ["D", "CLK"], "outputs": ["Q"],
//    "steps": [{"set": {"D": 1}, "pulse": "CLK", "ticks": 0, "expect": {"Q": 1}}]}
//   {"type": "watch", "output": "OUT", "ticks": 2000, "values": [0, 5, 4, 3, 2, 1]}
//       runs the circuit (its clocks) and compares the values the output shows, each change once
//   {"type": "all", "checks": [...]}
// Inputs are switches, buttons and input pins found by label; outputs are any labelled part (an
// LED, output pin or probe reads its input; other parts their first output).
#include "core/circuit.hpp"
#include "core/components.hpp"

#include <cstdint>
#include <filesystem>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace logic {

// Which part(s) of the circuit a check means
struct Selector {
	std::string label;        // "" = any label
	std::optional<Kind> kind; // nullopt = any kind
	std::string chip;         // with Kind::Chip: the chip name ("" = any)
	std::string pin;          // "connected" only: one pin by name ("" = any pin)
};

// One row of a sequence check
struct SequenceStep {
	std::vector<std::pair<std::string, std::uint32_t>> set;    // inputs to set first
	std::uint64_t ticks = 0;                                   // then let time pass (clocks)
	std::string pulse;                                         // then 0 -> 1 -> 0 on this input
	std::vector<std::pair<std::string, std::uint32_t>> expect; // then these outputs
};

struct Check {
	enum class Type { None, Has, Connected, TruthTable, Sequence, Watch, All };
	Type type = Type::None;
	// Has
	Selector what;
	int count = 1; // at least
	int max = -1;  // at most (-1: any number)
	// Connected
	Selector from, to;
	// TruthTable and Sequence
	std::vector<std::string> inputs, outputs;
	std::vector<std::vector<std::uint32_t>> rows; // truth table: input values, then output values
	std::vector<SequenceStep> sequence;
	// Watch: run for ticks and compare the values outputs[0] shows
	std::uint64_t ticks = 0;
	std::vector<std::uint32_t> values;
	// All
	std::vector<Check> checks;
};

struct CheckResult {
	bool passed = false;
	std::string message; // why it failed, e.g. "A=1, B=0: Y should be 1 but is 0"
};

// Runs a check on a document (compiled and simulated from power-on)
CheckResult runCheck(const Check& check, const Document& document);

struct LessonStep {
	std::string title;
	std::string text; // the explanation; paragraphs separated by blank lines
	std::vector<std::string> hints;
	Check check;
	std::optional<Document> solution; // the circuit after this step ("Show me")
};

struct Lesson {
	std::string id;
	std::string title;
	std::string summary;
	int difficulty = 1; // 1..3
	Document start;
	std::vector<int> locked;
	std::vector<LessonStep> steps;
};

struct LessonLoad {
	bool ok = false;
	std::string error;
	Lesson lesson;
};

LessonLoad loadLesson(std::string_view text);
LessonLoad loadLessonFile(const std::filesystem::path& path);

// The course: topics in order, each with its lessons in order (lessons/course.json):
// {"format": "logicsim-course", "version": 1,
//  "topics": [{"id": "signals", "title": "Signals and gates", "description": "...",
//              "lessons": ["first-circuit", "and-gate"]}]}
struct Topic {
	std::string id;
	std::string title;
	std::string description;
	std::vector<int> lessons; // indices into Course::lessons
};

struct Course {
	std::vector<Topic> topics;
	std::vector<Lesson> lessons;
	std::vector<std::string> warnings; // lessons that could not be loaded, unknown ids

	const Lesson* find(std::string_view id) const;
};

// Loads course.json and the lesson files it names from a folder. Problems with single lessons
// become warnings; a missing or broken course.json gives an empty course with a warning.
Course loadCourse(const std::filesystem::path& folder);

} // namespace logic
