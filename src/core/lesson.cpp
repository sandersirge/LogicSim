#include "core/lesson.hpp"

#include "core/compiler.hpp"
#include "core/json_io.hpp"
#include "core/simulator.hpp"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cctype>
#include <format>
#include <fstream>
#include <sstream>

namespace logic {

namespace {

using nlohmann::json;

constexpr int LESSON_VERSION = 1;
constexpr std::size_t SETTLE_BUDGET = 1'000'000;

// ------------------------------------------------------------------------------------- Checks

bool matches(const Selector& s, const Component& c) {
	if (!s.label.empty() && c.label != s.label) {
		return false;
	}
	if (s.kind && c.kind != *s.kind) {
		return false;
	}
	return s.chip.empty() || (c.kind == Kind::Chip && c.props.chip == s.chip);
}

// "an AND gate", "a switch called A", "a chip Half adder"
std::string describe(const Selector& s) {
	std::string what = "a part";
	if (s.kind == Kind::Chip && !s.chip.empty()) {
		what = std::format("a \"{}\" chip", s.chip);
	} else if (s.kind) {
		const KindInfo& kind = info(*s.kind);
		std::string name(kind.name);
		bool acronym =
		    name.size() > 1 && std::ranges::all_of(name, [](char ch) { return ch >= 'A' && ch <= 'Z'; });
		// "an" by sound: an AND, an LED, an XOR (letters said by name), but a NOT, a NAND, a NOR (words)
		bool vowelSound = acronym
		                      ? std::string_view("AEFHILMNORSX").contains(name[0])
		                      : std::string_view("AEIOU").contains(static_cast<char>(std::toupper(name[0])));
		if (name == "NOT" || name == "NAND" || name == "NOR") {
			vowelSound = false;
		}
		bool gate = kind.category == Category::Gates && *s.kind != Kind::Buffer;
		std::string lower = name;
		if (!acronym) {
			lower[0] = static_cast<char>(std::tolower(lower[0]));
		}
		what = std::format("{} {}{}", vowelSound ? "an" : "a", lower, gate ? " gate" : "");
	}
	if (!s.label.empty()) {
		what += std::format(" called {}", s.label);
	}
	return what;
}

std::string valueText(Value v) {
	if (!v.fullyKnown()) {
		return v.isX() ? "unknown (X)" : v.binary();
	}
	return std::to_string(v.bits);
}

bool isInput(Kind kind) {
	return kind == Kind::Switch || kind == Kind::Button || kind == Kind::InputPin;
}

// A compiled circuit with its inputs and outputs found by label
class Runner {
public:
	Runner(const Document& document, const std::vector<std::string>& inputs,
	       const std::vector<std::string>& outputs)
	    : doc_(document) {
		compiled_ = compile(doc_.main, doc_.library);
		for (const Diagnostic& d : compiled_.diagnostics) {
			if (d.error) {
				problem_ = "Fix the problems in the circuit first: " + d.message;
				return;
			}
		}
		sim_ = Simulator(compiled_.netlist);
		for (const std::string& name : inputs) {
			const Component* c = findLabel(name, true);
			if (c == nullptr || compiled_.prim(c->id) < 0) {
				problem_ = std::format("There is no switch, button or input pin called {}", name);
				return;
			}
			inputs_[name] = compiled_.prim(c->id);
		}
		for (const std::string& name : outputs) {
			const Component* c = findLabel(name, false);
			if (c == nullptr) {
				problem_ = std::format("Nothing in the circuit is called {}", name);
				return;
			}
			ComponentSpec spec = specOf(*c, doc_.library);
			if (spec.pins.empty()) {
				problem_ = std::format("{} has no pins to read", name);
				return;
			}
			int pin = 0;
			for (size_t i = 0; i < spec.pins.size(); i++) {
				if (spec.pins[i].output) {
					pin = static_cast<int>(i);
					break;
				}
			}
			outputs_[name] = compiled_.net(c->id, pin);
		}
	}

	const std::string& problem() const { return problem_; }

	void set(const std::string& name, std::uint32_t value) {
		int prim = inputs_.at(name);
		sim_.setSource(prim, Value::of(value, sim_.prim(prim).source.width));
	}
	bool settle() { return sim_.settle(SETTLE_BUDGET) == SettleResult::Stable; }
	void advance(std::uint64_t ticks) { sim_.advance(ticks, SETTLE_BUDGET); }
	Value read(const std::string& name) const {
		int net = outputs_.at(name);
		return net >= 0 ? sim_.value(net) : Value::x(1);
	}
	bool hasInput(const std::string& name) const { return inputs_.contains(name); }
	bool hasOutput(const std::string& name) const { return outputs_.contains(name); }

private:
	const Component* findLabel(const std::string& label, bool input) const {
		for (const Component& c : doc_.main.components) {
			if (c.label == label && (!input || isInput(c.kind))) {
				return &c;
			}
		}
		return nullptr;
	}

	const Document& doc_;
	Compiled compiled_;
	Simulator sim_;
	std::map<std::string, int> inputs_;  // label -> primitive
	std::map<std::string, int> outputs_; // label -> net
	std::string problem_;
};

CheckResult checkHas(const Check& check, const Document& doc) {
	int found = static_cast<int>(std::ranges::count_if(
	    doc.main.components, [&](const Component& c) { return matches(check.what, c); }));
	std::string what = describe(check.what);
	if (check.max >= 0 && found > check.max) {
		if (check.max == 0) {
			return {false, std::format("Do it without {}: take {} out", what, found == 1 ? "it" : "them")};
		}
		return {false, std::format("Use at most {} of {} ({} now)", check.max, what, found)};
	}
	if (found >= check.count) {
		return {true, {}};
	}
	if (check.count > 1) {
		return {false, std::format("Place {} of {} ({} so far)", check.count, what, found)};
	}
	return {false, std::format("Place {}", what)};
}

CheckResult checkConnected(const Check& check, const Document& doc) {
	Compiled compiled = compile(doc.main, doc.library);
	auto nets = [&](const Selector& s) {
		std::vector<int> result;
		for (const Component& c : doc.main.components) {
			if (!matches(s, c)) {
				continue;
			}
			ComponentSpec spec = specOf(c, doc.library);
			for (size_t i = 0; i < spec.pins.size(); i++) {
				if (s.pin.empty() || spec.pins[i].name == s.pin) {
					int net = compiled.net(c.id, static_cast<int>(i));
					if (net >= 0) {
						result.push_back(net);
					}
				}
			}
		}
		return result;
	};
	std::vector<int> a = nets(check.from), b = nets(check.to);
	for (int net : a) {
		if (std::ranges::find(b, net) != b.end()) {
			return {true, {}};
		}
	}
	return {false, std::format("Connect {} to {}", describe(check.from), describe(check.to))};
}

std::string assignments(const std::vector<std::string>& names, const std::vector<std::uint32_t>& values) {
	std::string text;
	for (size_t i = 0; i < names.size() && i < values.size(); i++) {
		text += std::format("{}{}={}", text.empty() ? "" : ", ", names[i], values[i]);
	}
	return text;
}

CheckResult checkTruthTable(const Check& check, const Document& doc) {
	Runner runner(doc, check.inputs, check.outputs);
	if (!runner.problem().empty()) {
		return {false, runner.problem()};
	}
	for (const std::vector<std::uint32_t>& row : check.rows) {
		for (size_t i = 0; i < check.inputs.size(); i++) {
			runner.set(check.inputs[i], row[i]);
		}
		std::string when = assignments(check.inputs, row);
		if (!runner.settle()) {
			return {false, std::format("With {} the circuit does not settle (it oscillates)", when)};
		}
		for (size_t k = 0; k < check.outputs.size(); k++) {
			std::uint32_t want = row[check.inputs.size() + k];
			Value got = runner.read(check.outputs[k]);
			if (!got.fullyKnown() || got.bits != (want & got.mask())) {
				return {false, std::format("{}: {} should be {} but is {}", when, check.outputs[k], want,
				                           valueText(got))};
			}
		}
	}
	return {true, {}};
}

std::string valueList(const std::vector<std::uint32_t>& values) {
	std::string text;
	for (std::uint32_t v : values) {
		text += (text.empty() ? "" : ", ") + std::to_string(v);
	}
	return text;
}

CheckResult checkWatch(const Check& check, const Document& doc) {
	Runner runner(doc, {}, check.outputs);
	if (!runner.problem().empty()) {
		return {false, runner.problem()};
	}
	const std::string& name = check.outputs[0];
	std::vector<std::uint32_t> seen;
	bool unknown = false;
	runner.settle();
	for (std::uint64_t t = 0; t <= check.ticks && seen.size() <= check.values.size(); t++) {
		Value v = runner.read(name);
		if (!v.fullyKnown()) {
			unknown = true;
		} else if (seen.empty() || seen.back() != v.bits) {
			seen.push_back(v.bits);
		}
		runner.advance(1);
	}
	if (seen == check.values) {
		return {true, {}};
	}
	std::string got = seen.empty() ? (unknown ? "only unknown (X)" : "nothing") : valueList(seen);
	if (seen.size() > check.values.size()) {
		got += " ...";
	}
	return {false, std::format("{} should show {} but showed {}", name, valueList(check.values), got)};
}

CheckResult checkSequence(const Check& check, const Document& doc) {
	Runner runner(doc, check.inputs, check.outputs);
	if (!runner.problem().empty()) {
		return {false, runner.problem()};
	}
	runner.settle();
	for (size_t s = 0; s < check.sequence.size(); s++) {
		const SequenceStep& step = check.sequence[s];
		std::string done;
		for (const auto& [name, value] : step.set) {
			runner.set(name, value);
			done += std::format("{}{}={}", done.empty() ? "" : ", ", name, value);
		}
		if (!runner.settle()) {
			return {false, std::format("Step {}: the circuit does not settle (it oscillates)", s + 1)};
		}
		if (step.ticks > 0) {
			runner.advance(step.ticks);
			done += std::format("{}{} ticks", done.empty() ? "" : ", ", step.ticks);
		}
		if (!step.pulse.empty()) {
			runner.set(step.pulse, 1);
			runner.settle();
			runner.set(step.pulse, 0);
			if (!runner.settle()) {
				return {false, std::format("Step {}: the circuit does not settle (it oscillates)", s + 1)};
			}
			done += std::format("{}a {} pulse", done.empty() ? "" : ", ", step.pulse);
		}
		for (const auto& [name, want] : step.expect) {
			Value got = runner.read(name);
			if (!got.fullyKnown() || got.bits != (want & got.mask())) {
				return {false,
				        std::format("Step {}{}: {} should be {} but is {}", s + 1,
				                    done.empty() ? "" : " (after " + done + ")", name, want, valueText(got))};
			}
		}
	}
	return {true, {}};
}

// ------------------------------------------------------------------------------------ Loading

struct LoadError {
	std::string message;
};

[[noreturn]] void fail(std::string message) {
	throw LoadError{std::move(message)};
}

Selector selectorFromJson(const json& j) {
	Selector s;
	if (!j.is_object()) {
		fail("a part selector must be an object like {\"label\": \"A\"}");
	}
	s.label = j.value("label", std::string{});
	s.chip = j.value("chip", std::string{});
	s.pin = j.value("pin", std::string{});
	if (j.contains("kind")) {
		std::string id = j["kind"].get<std::string>();
		s.kind = kindFromId(id);
		if (!s.kind) {
			fail(std::format("unknown part kind \"{}\"", id));
		}
	}
	if (!s.chip.empty()) {
		s.kind = Kind::Chip;
	}
	return s;
}

std::vector<std::pair<std::string, std::uint32_t>> valuesFromJson(const json& j) {
	std::vector<std::pair<std::string, std::uint32_t>> values;
	for (const auto& [name, value] : j.items()) {
		values.emplace_back(name, value.get<std::uint32_t>());
	}
	return values;
}

Check checkFromJson(const json& j) {
	Check check;
	std::string type = j.value("type", std::string{});
	if (type == "has") {
		check.type = Check::Type::Has;
		check.what = selectorFromJson(j);
		check.max = j.value("max", -1);
		check.count = j.value("count", check.max >= 0 ? 0 : 1);
	} else if (type == "connected") {
		check.type = Check::Type::Connected;
		check.from = selectorFromJson(j.at("from"));
		check.to = selectorFromJson(j.at("to"));
	} else if (type == "truth_table") {
		check.type = Check::Type::TruthTable;
		check.inputs = j.at("inputs").get<std::vector<std::string>>();
		check.outputs = j.at("outputs").get<std::vector<std::string>>();
		check.rows = j.at("rows").get<std::vector<std::vector<std::uint32_t>>>();
		for (const auto& row : check.rows) {
			if (row.size() != check.inputs.size() + check.outputs.size()) {
				fail(std::format("a truth table row has {} values, not {}", row.size(),
				                 check.inputs.size() + check.outputs.size()));
			}
		}
		if (check.rows.empty()) {
			fail("a truth table needs rows");
		}
	} else if (type == "sequence") {
		check.type = Check::Type::Sequence;
		check.inputs = j.at("inputs").get<std::vector<std::string>>();
		check.outputs = j.at("outputs").get<std::vector<std::string>>();
		for (const json& js : j.at("steps")) {
			SequenceStep step;
			step.set = valuesFromJson(js.value("set", json::object()));
			step.ticks = js.value("ticks", std::uint64_t{0});
			step.pulse = js.value("pulse", std::string{});
			step.expect = valuesFromJson(js.value("expect", json::object()));
			auto known = [&](const std::vector<std::string>& names, const std::string& name) {
				return std::ranges::find(names, name) != names.end();
			};
			for (const auto& [name, value] : step.set) {
				if (!known(check.inputs, name)) {
					fail(std::format("sequence sets {}, which is not in its inputs", name));
				}
			}
			if (!step.pulse.empty() && !known(check.inputs, step.pulse)) {
				fail(std::format("sequence pulses {}, which is not in its inputs", step.pulse));
			}
			for (const auto& [name, value] : step.expect) {
				if (!known(check.outputs, name)) {
					fail(std::format("sequence expects {}, which is not in its outputs", name));
				}
			}
			check.sequence.push_back(std::move(step));
		}
	} else if (type == "watch") {
		check.type = Check::Type::Watch;
		check.outputs = {j.at("output").get<std::string>()};
		check.ticks = j.at("ticks").get<std::uint64_t>();
		check.values = j.at("values").get<std::vector<std::uint32_t>>();
		if (check.values.empty() || check.ticks == 0) {
			fail("a watch check needs ticks and values");
		}
	} else if (type == "all") {
		check.type = Check::Type::All;
		for (const json& jc : j.at("checks")) {
			check.checks.push_back(checkFromJson(jc));
		}
	} else {
		fail(std::format("unknown check type \"{}\"", type));
	}
	return check;
}

// A document from the "start" / "solution" object ({"circuit": ..., "chips": ...})
Document documentFromJson(const json& j, const std::string& what) {
	json file = {{"format", "logicsim"}, {"version", 1}};
	if (j.contains("circuit")) {
		file["circuit"] = j["circuit"];
	}
	if (j.contains("chips")) {
		file["chips"] = j["chips"];
	}
	LoadResult loaded = loadDocument(file.dump());
	if (!loaded.ok) {
		fail(what + ": " + loaded.error);
	}
	if (!loaded.warnings.empty()) {
		fail(what + ": " + loaded.warnings.front());
	}
	return std::move(loaded.document);
}

std::string readFile(const std::filesystem::path& path, std::string& error) {
	std::ifstream file(path, std::ios::binary);
	if (!file) {
		error = std::format("Could not open {}", path.string());
		return {};
	}
	std::stringstream buffer;
	buffer << file.rdbuf();
	return buffer.str();
}

} // namespace

CheckResult runCheck(const Check& check, const Document& document) {
	switch (check.type) {
	case Check::Type::None:
		return {true, {}};
	case Check::Type::Has:
		return checkHas(check, document);
	case Check::Type::Connected:
		return checkConnected(check, document);
	case Check::Type::TruthTable:
		return checkTruthTable(check, document);
	case Check::Type::Watch:
		return checkWatch(check, document);
	case Check::Type::Sequence:
		return checkSequence(check, document);
	case Check::Type::All:
		for (const Check& part : check.checks) {
			CheckResult result = runCheck(part, document);
			if (!result.passed) {
				return result;
			}
		}
		return {true, {}};
	}
	return {false, "Unknown check"};
}

LessonLoad loadLesson(std::string_view text) {
	LessonLoad result;
	try {
		json j = json::parse(text);
		if (!j.is_object() || j.value("format", std::string{}) != "logicsim-lesson") {
			result.error = "Not a LogicSim lesson";
			return result;
		}
		if (j.value("version", 0) > LESSON_VERSION) {
			result.error = "The lesson needs a newer version of LogicSim";
			return result;
		}
		Lesson& lesson = result.lesson;
		lesson.id = j.at("id").get<std::string>();
		lesson.title = j.at("title").get<std::string>();
		lesson.summary = j.value("summary", std::string{});
		lesson.difficulty = std::clamp(j.value("difficulty", 1), 1, 3);
		lesson.start = documentFromJson(j.value("start", json::object()), "start circuit");
		lesson.locked = j.value("locked", std::vector<int>{});
		for (int id : lesson.locked) {
			if (lesson.start.main.find(id) == nullptr) {
				fail(std::format("locked part {} is not in the start circuit", id));
			}
		}
		const json& steps = j.at("steps");
		for (size_t i = 0; i < steps.size(); i++) {
			const json& js = steps[i];
			std::string where = std::format("step {}", i + 1);
			try {
				LessonStep step;
				step.title = js.value("title", std::string{});
				step.text = js.at("text").get<std::string>();
				step.hints = js.value("hints", std::vector<std::string>{});
				if (js.contains("check")) {
					step.check = checkFromJson(js["check"]);
				}
				if (js.contains("solution")) {
					step.solution = documentFromJson(js["solution"], "solution");
				}
				if (step.check.type != Check::Type::None && !step.solution) {
					fail("a step with a check needs a solution");
				}
				lesson.steps.push_back(std::move(step));
			} catch (const LoadError& e) {
				fail(where + ": " + e.message);
			} catch (const json::exception& e) {
				fail(where + ": " + e.what());
			}
		}
		if (lesson.steps.empty()) {
			fail("a lesson needs steps");
		}
		result.ok = true;
	} catch (const LoadError& e) {
		result.error = e.message;
	} catch (const json::exception& e) {
		result.error = e.what();
	}
	if (!result.ok) {
		result.lesson = {};
	}
	return result;
}

LessonLoad loadLessonFile(const std::filesystem::path& path) {
	LessonLoad result;
	std::string text = readFile(path, result.error);
	if (!result.error.empty()) {
		return result;
	}
	result = loadLesson(text);
	if (!result.ok) {
		result.error = std::format("{}: {}", path.filename().string(), result.error);
	}
	return result;
}

const Lesson* Course::find(std::string_view id) const {
	auto it = std::ranges::find(lessons, id, &Lesson::id);
	return it == lessons.end() ? nullptr : &*it;
}

Course loadCourse(const std::filesystem::path& folder) {
	Course course;
	std::string error;
	std::string text = readFile(folder / "course.json", error);
	if (!error.empty()) {
		course.warnings.push_back(error);
		return course;
	}
	try {
		json j = json::parse(text);
		if (j.value("format", std::string{}) != "logicsim-course") {
			course.warnings.push_back("course.json is not a LogicSim course");
			return course;
		}
		for (const json& jt : j.at("topics")) {
			Topic topic;
			topic.id = jt.at("id").get<std::string>();
			topic.title = jt.at("title").get<std::string>();
			topic.description = jt.value("description", std::string{});
			for (const std::string& id : jt.value("lessons", std::vector<std::string>{})) {
				if (course.find(id) != nullptr) {
					course.warnings.push_back(std::format("Lesson {} is listed twice", id));
					continue;
				}
				LessonLoad loaded = loadLessonFile(folder / (id + ".json"));
				if (!loaded.ok) {
					course.warnings.push_back(loaded.error);
					continue;
				}
				if (loaded.lesson.id != id) {
					course.warnings.push_back(std::format(
					    "{}.json has the id \"{}\"; it should match the file name", id, loaded.lesson.id));
					continue;
				}
				topic.lessons.push_back(static_cast<int>(course.lessons.size()));
				course.lessons.push_back(std::move(loaded.lesson));
			}
			course.topics.push_back(std::move(topic));
		}
	} catch (const json::exception& e) {
		course.warnings.push_back(std::format("course.json: {}", e.what()));
		course.topics.clear();
		course.lessons.clear();
	}
	return course;
}

} // namespace logic
