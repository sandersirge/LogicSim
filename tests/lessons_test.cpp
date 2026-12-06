// The lessons of the learning mode: every shipped lesson loads and its solutions pass its checks;
// the check types, their messages and lesson loading errors; progress and its file.
#include "bench.hpp"
#include "core/json_io.hpp"
#include "core/lesson.hpp"
#include "core/progress.hpp"

#include <filesystem>

using namespace test;

namespace {

// ------------------------------------------------------------------- The shipped lessons

void testShippedLessons() {
	Course course = loadCourse(LOGICSIM_LESSONS_DIR);
	for (const std::string& w : course.warnings) {
		check(false, "course warning: " + w);
	}
	check(course.topics.size() == 7, std::format("seven topics ({})", course.topics.size()));
	check(!course.lessons.empty(), "there are lessons");
	for (const Lesson& lesson : course.lessons) {
		check(!lesson.title.empty() && !lesson.summary.empty(), lesson.id + ": title and summary");
		const Document* latest = &lesson.start;
		for (size_t i = 0; i < lesson.steps.size(); i++) {
			const LessonStep& step = lesson.steps[i];
			std::string where = std::format("{} step {}", lesson.id, i + 1);
			check(!step.text.empty(), where + ": has text");
			if (step.solution) {
				latest = &*step.solution;
				for (int id : lesson.locked) {
					check(step.solution->main.find(id) != nullptr,
					      where + ": the solution keeps locked part " + std::to_string(id));
				}
			}
			if (step.check.type == Check::Type::None) {
				continue;
			}
			CheckResult solved = runCheck(step.check, *latest);
			check(solved.passed, where + ": the solution passes (" + solved.message + ")");
			CheckResult unsolved = runCheck(step.check, lesson.start);
			check(!unsolved.passed, where + ": the start circuit does not pass already");
			check(!unsolved.message.empty(), where + ": a failing check says why");
		}
	}
}

// -------------------------------------------------------------------------------- Checks

Check has(Kind kind, int count = 1, std::string label = {}) {
	Check c;
	c.type = Check::Type::Has;
	c.what.kind = kind;
	c.what.label = std::move(label);
	c.count = count;
	return c;
}

void testHasMessages() {
	Document doc;
	check(runCheck(has(Kind::And), doc).message == "Place an AND gate",
	      runCheck(has(Kind::And), doc).message);
	check(runCheck(has(Kind::Not), doc).message == "Place a NOT gate", runCheck(has(Kind::Not), doc).message);
	check(runCheck(has(Kind::Led, 1, "Y"), doc).message == "Place an LED called Y",
	      runCheck(has(Kind::Led, 1, "Y"), doc).message);
	check(runCheck(has(Kind::Switch), doc).message == "Place a switch",
	      runCheck(has(Kind::Switch), doc).message);
	check(runCheck(has(Kind::Xor), doc).message == "Place an XOR gate",
	      runCheck(has(Kind::Xor), doc).message);
	doc.main.add(Kind::And);
	check(runCheck(has(Kind::And), doc).passed, "one AND is enough");
	Check none = has(Kind::And, 0);
	none.max = 0;
	CheckResult without = runCheck(none, doc);
	check(!without.passed && without.message == "Do it without an AND gate: take it out", without.message);
	none.max = 1;
	check(runCheck(none, doc).passed, "one AND is allowed with max 1");
	CheckResult two = runCheck(has(Kind::And, 2), doc);
	check(!two.passed && two.message == "Place 2 of an AND gate (1 so far)", two.message);
}

void testConnected() {
	Bench b;
	int a = b.add(Kind::Switch, defaultProps(Kind::Switch), "A");
	int g = b.gate(Kind::And);
	b.add(Kind::Led, defaultProps(Kind::Led), "Y");
	b.wire(a, "out", g, "in1");
	Check c;
	c.type = Check::Type::Connected;
	c.from.label = "A";
	c.to.kind = Kind::And;
	check(runCheck(c, b.doc).passed, "A reaches the AND gate");
	c.to.pin = "in0";
	CheckResult wrongPin = runCheck(c, b.doc);
	check(!wrongPin.passed, "but not its in0 pin");
	c.to = Selector{"Y", std::nullopt, {}, {}};
	check(runCheck(c, b.doc).message == "Connect a part called A to a part called Y",
	      runCheck(c, b.doc).message);
}

Document xorDocument(bool wrong) {
	Bench b;
	int a = b.add(Kind::Switch, defaultProps(Kind::Switch), "A");
	int bb = b.add(Kind::Switch, defaultProps(Kind::Switch), "B");
	int g = b.gate(wrong ? Kind::Or : Kind::Xor);
	int y = b.add(Kind::Led, defaultProps(Kind::Led), "Y");
	b.wire(a, "out", g, "in0");
	b.wire(bb, "out", g, "in1");
	b.wire(g, "out", y, "in");
	return b.doc;
}

Check xorTable() {
	Check c;
	c.type = Check::Type::TruthTable;
	c.inputs = {"A", "B"};
	c.outputs = {"Y"};
	c.rows = {{0, 0, 0}, {0, 1, 1}, {1, 0, 1}, {1, 1, 0}};
	return c;
}

void testTruthTable() {
	check(runCheck(xorTable(), xorDocument(false)).passed, "XOR passes the XOR table");
	CheckResult wrong = runCheck(xorTable(), xorDocument(true));
	check(!wrong.passed && wrong.message == "A=1, B=1: Y should be 0 but is 1", wrong.message);

	Check missing = xorTable();
	missing.inputs = {"A", "C"};
	CheckResult noInput = runCheck(missing, xorDocument(false));
	check(noInput.message == "There is no switch, button or input pin called C", noInput.message);
	missing = xorTable();
	missing.outputs = {"Q"};
	check(runCheck(missing, xorDocument(false)).message == "Nothing in the circuit is called Q",
	      "missing output");

	// An unconnected LED reads X
	Bench open;
	open.add(Kind::Switch, defaultProps(Kind::Switch), "A");
	open.add(Kind::Switch, defaultProps(Kind::Switch), "B");
	open.add(Kind::Led, defaultProps(Kind::Led), "Y");
	CheckResult x = runCheck(xorTable(), open.doc);
	check(x.message == "A=0, B=0: Y should be 0 but is unknown (X)", x.message);

	// A circuit with an error is not run
	Bench bad = Bench{};
	bad.doc = xorDocument(false);
	Props wide = defaultProps(Kind::InputPin);
	wide.width = 4;
	int w = bad.add(Kind::InputPin, wide);
	int g = bad.gate(Kind::And);
	bad.wire(w, "out", g, "in0");
	CheckResult broken = runCheck(xorTable(), bad.doc);
	check(broken.message.starts_with("Fix the problems in the circuit first: Width mismatch"),
	      broken.message);
}

void testOscillation() {
	// Y = NOT Y through a NAND enabled by A: oscillates when A = 1
	Bench b;
	int a = b.add(Kind::Switch, defaultProps(Kind::Switch), "A");
	int g = b.gate(Kind::Nand);
	int y = b.add(Kind::Led, defaultProps(Kind::Led), "Y");
	b.wire(a, "out", g, "in0");
	b.wire(g, "out", g, "in1");
	b.wire(g, "out", y, "in");
	Check c;
	c.type = Check::Type::TruthTable;
	c.inputs = {"A"};
	c.outputs = {"Y"};
	c.rows = {{0, 1}, {1, 0}};
	CheckResult r = runCheck(c, b.doc);
	check(r.message == "With A=1 the circuit does not settle (it oscillates)", r.message);
}

void testSequence() {
	Bench b;
	int d = b.add(Kind::Switch, defaultProps(Kind::Switch), "D");
	int clk = b.add(Kind::Button, defaultProps(Kind::Button), "CLK");
	int ff = b.add(Kind::DFlipFlop);
	int q = b.add(Kind::Led, defaultProps(Kind::Led), "Q");
	b.wire(d, "out", ff, "D");
	b.wire(clk, "out", ff, "CLK");
	b.wire(ff, "Q", q, "in");
	Check c;
	c.type = Check::Type::Sequence;
	c.inputs = {"D", "CLK"};
	c.outputs = {"Q"};
	c.sequence = {{{{"D", 1}}, 0, "", {{"Q", 0}}},
	              {{}, 0, "CLK", {{"Q", 1}}},
	              {{{"D", 0}}, 0, "", {{"Q", 1}}},
	              {{}, 0, "CLK", {{"Q", 0}}}};
	CheckResult r = runCheck(c, b.doc);
	check(r.passed, "D flip-flop sequence: " + r.message);
	c.sequence[1].expect = {{"Q", 0}};
	r = runCheck(c, b.doc);
	check(r.message == "Step 2 (after a CLK pulse): Q should be 0 but is 1", r.message);

	// Time passing: a clock into a counter
	Bench k;
	Props clock = defaultProps(Kind::Clock);
	clock.period = 4;
	int ck = k.add(Kind::Clock, clock, "clock");
	int cnt = k.add(Kind::Counter);
	Props probe = defaultProps(Kind::Probe);
	probe.width = 4;
	int p = k.add(Kind::Probe, probe, "N");
	k.wire(ck, "out", cnt, "CLK");
	k.wire(cnt, "Q", p, "in");
	Check t;
	t.type = Check::Type::Sequence;
	t.outputs = {"N"};
	t.sequence = {{{}, 12, "", {{"N", 3}}}};
	r = runCheck(t, k.doc);
	check(r.passed, "a clock counts with ticks: " + r.message);

	// Watch: the values an output shows while the circuit runs
	Check w;
	w.type = Check::Type::Watch;
	w.outputs = {"N"};
	w.ticks = 13;
	w.values = {0, 1, 2, 3};
	r = runCheck(w, k.doc);
	check(r.passed, "watch: a counter shows 0, 1, 2, 3 in 13 ticks: " + r.message);
	w.values = {0, 1, 3};
	r = runCheck(w, k.doc);
	check(r.message == "N should show 0, 1, 3 but showed 0, 1, 2, 3 ...", r.message);
}

// ------------------------------------------------------------------------------- Loading

std::string lessonText(const std::string& steps, const std::string& extra = {}) {
	return R"({"format": "logicsim-lesson", "version": 1, "id": "t", "title": "T", "summary": "S",
	           "start": {"circuit": {"components": [{"id": 1, "type": "switch", "x": 0, "y": 0, "label": "A"}],
	                                 "wires": []}},)" +
	       extra + R"("steps": )" + steps + "}";
}

void testLoading() {
	LessonLoad ok =
	    loadLesson(lessonText(R"([{"text": "Read this"}])", R"("locked": [1], "difficulty": 9,)"));
	check(ok.ok, "a minimal lesson loads: " + ok.error);
	check(ok.lesson.difficulty == 3 && ok.lesson.locked == std::vector<int>{1},
	      "difficulty clamped, locked read");

	auto error = [](const std::string& text) { return loadLesson(text).error; };
	check(error("{}") == "Not a LogicSim lesson", "wrong format");
	check(error(lessonText("[]")) == "a lesson needs steps", "no steps");
	check(error(lessonText(R"([{"text": "x", "check": {"type": "magic"}}])")) ==
	          "step 1: unknown check type \"magic\"",
	      error(lessonText(R"([{"text": "x", "check": {"type": "magic"}}])")));
	check(error(lessonText(R"([{"text": "x", "check": {"type": "has", "kind": "and"}}])")) ==
	          "step 1: a step with a check needs a solution",
	      "check without solution");
	check(error(lessonText(R"([{"text": "x"}])", R"("locked": [7],)")) ==
	          "locked part 7 is not in the start circuit",
	      "locked part missing");
	std::string rows = error(lessonText(
	    R"([{"text": "x", "check": {"type": "truth_table", "inputs": ["A"], "outputs": ["Y"], "rows": [[0]]},
	        "solution": {}}])"));
	check(rows == "step 1: a truth table row has 1 values, not 2", rows);
	std::string seq = error(lessonText(
	    R"([{"text": "x", "check": {"type": "sequence", "inputs": ["A"], "outputs": ["Y"],
	        "steps": [{"pulse": "CLK"}]}, "solution": {}}])"));
	check(seq == "step 1: sequence pulses CLK, which is not in its inputs", seq);
	std::string kind =
	    error(lessonText(R"([{"text": "x", "check": {"type": "has", "kind": "flux"}, "solution": {}}])"));
	check(kind == "step 1: unknown part kind \"flux\"", kind);

	Course none = loadCourse(std::filesystem::path(LOGICSIM_LESSONS_DIR) / "no-such-folder");
	check(none.topics.empty() && none.warnings.size() == 1, "a missing course gives a warning");
}

// ------------------------------------------------------------------------------ Progress

Lesson lessonWithSteps(const std::string& id, int steps) {
	Lesson lesson;
	lesson.id = id;
	lesson.steps.resize(static_cast<size_t>(steps));
	return lesson;
}

void testProgress() {
	Course course;
	course.lessons = {lessonWithSteps("a", 2), lessonWithSteps("b", 6)};
	course.topics = {Topic{"t", "T", "", {0, 1}}, Topic{"empty", "E", "", {}}};
	const Lesson& a = course.lessons[0];
	const Lesson& b = course.lessons[1];

	Progress p;
	check(p.fraction(course) == 0.0 && !p.completed(course, course.topics[0]), "nothing done yet");
	check(p.next(course) == &a && p.completedCount(course) == 0, "the next lesson is the first");
	p.completeStep(a, 0);
	check(p.fraction(a) == 0.5 && !p.completed(a), "half of lesson a");
	p.completeStep(a, 1);
	check(p.completed(a) && p.fraction(a) == 1.0, "lesson a done");
	check(p.next(course) == &b && p.completedCount(course) == 1, "then the next one");
	p.completeStep(b, 2);
	check(p.of("b").steps == 3, "steps done count from the first");
	p.completeStep(b, 0);
	check(p.of("b").steps == 3, "repeating an earlier step does not go back");
	check(p.fraction(course, course.topics[0]) == 5.0 / 8.0, "topic weighted by steps");
	check(!p.completed(course, course.topics[1]), "a topic without lessons is never completed");
	p.hintShown(b);
	p.hintShown(b);
	p.restart(a);
	check(p.of("a").steps == 0 && p.completed(a) && p.fraction(a) == 1.0, "restarting keeps the tick");

	p.tourSeen = true;
	Progress loaded = loadProgress(saveProgress(p));
	check(loaded.tourSeen, "the tour being seen is kept");
	check(!loadProgress(R"({"format": "logicsim-progress", "lessons": {}})").tourSeen,
	      "a file without it: not seen");
	check(saveProgress(loaded) == saveProgress(p), "save -> load -> save is identical");
	check(loaded.of("b").hints == 2 && loaded.of("b").steps == 3 && loaded.completed(a), "values kept");
	check(loadProgress("garbage").lessons.empty() && loadProgress("{}").lessons.empty(),
	      "a broken file is empty");

	// The file: written twice to the same place (the second replaces the first)
	std::filesystem::path folder = std::filesystem::temp_directory_path() / "logicsim-progress-test";
	std::filesystem::remove_all(folder);
	std::filesystem::path file = folder / "nested" / "progress.json";
	std::string error;
	check(saveProgressFile(file, p, error), "first save: " + error);
	p.completeStep(b, 5);
	check(saveProgressFile(file, p, error), "second save replaces it: " + error);
	check(loadProgressFile(file).completed(b), "the saved file has the latest progress");
	check(p.next(course) == nullptr && p.completedCount(course) == 2, "all done: no next lesson");
	check(!std::filesystem::exists(file.string() + ".tmp"), "no temporary file left");
	check(loadProgressFile(folder / "missing.json").lessons.empty(), "a missing file is empty progress");
	std::filesystem::remove_all(folder);

	check(!settingsFolder().empty() && settingsFolder().filename() == "LogicSim", settingsFolder().string());
}

} // namespace

int main() {
	testShippedLessons();
	testHasMessages();
	testConnected();
	testTruthTable();
	testOscillation();
	testSequence();
	testLoading();
	testProgress();
	return report("lessons_test");
}
