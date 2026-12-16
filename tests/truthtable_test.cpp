// Truth tables: the cases in truthtable_cases.json (shared with the web version's tests), the
// minimiser, a selection, the copy formats and a table of the full 16 bits.
#include "check.hpp"
#include "core/json_io.hpp"
#include "core/truth_table.hpp"

#include <nlohmann/json.hpp>

#include <chrono>
#include <filesystem>
#include <format>
#include <fstream>
#include <sstream>

using test::check;

namespace {

const std::filesystem::path ROOT = LOGICSIM_SOURCE_DIR;

nlohmann::json readJson(const std::filesystem::path& path) {
	std::ifstream file(path, std::ios::binary);
	std::stringstream text;
	text << file.rdbuf();
	return nlohmann::json::parse(text.str());
}

std::vector<std::string> names(const std::vector<logic::TruthColumn>& columns) {
	std::vector<std::string> result;
	for (const logic::TruthColumn& c : columns) {
		result.push_back(c.name);
	}
	return result;
}

void sharedCases() {
	nlohmann::json cases = readJson(ROOT / "tests" / "truthtable_cases.json");
	for (const nlohmann::json& c : cases["cases"]) {
		std::string name = c["name"];
		logic::LoadResult loaded = logic::loadDocument(c["document"].dump());
		check(loaded.ok, name + ": loads");
		logic::TruthTable table = logic::truthTable(loaded.document.main, loaded.document.library);
		if (c.contains("error")) {
			check(table.error == c["error"].get<std::string>(), name + ": " + table.error);
			continue;
		}
		check(table.error.empty(), name + ": a table (" + table.error + ")");
		check(names(table.inputs) == c["inputs"].get<std::vector<std::string>>(), name + ": the inputs");
		check(names(table.outputs) == c["outputs"].get<std::vector<std::string>>(), name + ": the outputs");
		check(table.sequential == c["sequential"].get<bool>(), name + ": sequential or not");
		std::string text = logic::formatTable(table, logic::TableFormat::Text, logic::TableBase::Binary);
		check(text == c["text"].get<std::string>(), name + ": the table\n" + text);
		std::vector<std::string> got = logic::expressions(table);
		std::string all;
		for (const std::string& e : got) {
			all += e + "\n";
		}
		check(got == c["expressions"].get<std::vector<std::string>>(), name + ": the expressions\n" + all);
	}
	for (const nlohmann::json& m : cases["minimise"]) {
		auto ones = m["ones"].get<std::vector<std::uint32_t>>();
		auto dontCares = m["dontCares"].get<std::vector<std::uint32_t>>();
		auto vars = m["names"].get<std::vector<std::string>>();
		std::string text = logic::minimise(m["n"].get<int>(), ones, dontCares, vars);
		check(text == m["text"].get<std::string>(),
		      "minimise to " + m["text"].get<std::string>() + ": " + text);
	}
}

// Every function of 3 variables: the expression is true exactly on its ones
void everyFunction() {
	std::vector<std::string> vars{"A", "B", "C"};
	bool all = true;
	for (std::uint32_t f = 0; f < 256; f++) {
		std::vector<std::uint32_t> ones;
		for (std::uint32_t row = 0; row < 8; row++) {
			if (f >> row & 1) {
				ones.push_back(row);
			}
		}
		std::string text = logic::minimise(3, ones, {}, vars);
		for (std::uint32_t row = 0; row < 8; row++) {
			bool value = false;
			if (text == "1") {
				value = true;
			} else if (text != "0") {
				std::stringstream terms(text);
				std::string term;
				while (std::getline(terms, term, '+')) {
					bool on = true;
					for (int v = 0; v < 3; v++) {
						std::string name = vars[static_cast<size_t>(v)];
						bool bit = row >> (2 - v) & 1;
						size_t at = term.find(name);
						if (at == std::string::npos) {
							continue;
						}
						bool negated = at + 1 < term.size() && term[at + 1] == '\'';
						on = on && (negated ? !bit : bit);
					}
					value = value || on;
				}
			}
			all = all && value == static_cast<bool>(f >> row & 1);
		}
	}
	check(all, "every function of 3 variables is minimised to an expression with the same ones");
}

void selection() {
	logic::LoadResult loaded = logic::loadFile(ROOT / "examples" / "basics.json");
	check(loaded.ok, "basics.json loads");
	const logic::Circuit& main = loaded.document.main;
	logic::TruthTable whole = logic::truthTable(main, loaded.document.library);
	check(whole.error.empty() && !whole.inputs.empty(), "basics.json has a table (" + whole.error + ")");
	// Select one input and one output: only those are columns
	int in = -1, out = -1;
	for (const logic::Component& c : main.components) {
		if (in < 0 && c.kind == logic::Kind::Switch) {
			in = c.id;
		}
		if (out < 0 && c.kind == logic::Kind::Led) {
			out = c.id;
		}
	}
	std::vector<int> picked{in, out};
	logic::TruthTable part = logic::truthTable(main, loaded.document.library, picked);
	check(part.inputs.size() == 1 && part.outputs.size() == 1 && part.rows.size() == 2,
	      "a selection makes a table of the selected input and output");
}

void formats() {
	nlohmann::json cases = readJson(ROOT / "tests" / "truthtable_cases.json");
	const nlohmann::json& c = cases["cases"][0]; // AND
	logic::LoadResult loaded = logic::loadDocument(c["document"].dump());
	logic::TruthTable table = logic::truthTable(loaded.document.main, loaded.document.library);
	std::string md = logic::formatTable(table, logic::TableFormat::Markdown, logic::TableBase::Binary);
	check(md == "| A | B | Y |\n|---|---|---|\n| 0 | 0 | 0 |\n| 0 | 1 | 0 |\n| 1 | 0 | 0 |\n| 1 | 1 | 1 |\n",
	      "Markdown:\n" + md);
	std::string csv = logic::formatTable(table, logic::TableFormat::Csv, logic::TableBase::Binary);
	check(csv == "A,B,Y\n0,0,0\n0,1,0\n1,0,0\n1,1,1\n", "CSV:\n" + csv);
	check(logic::cellText(logic::Value::of(10, 4), logic::TableBase::Hex) == "A", "hex cell");
	check(logic::cellText(logic::Value::of(10, 4), logic::TableBase::Decimal) == "10", "decimal cell");
	check(logic::cellText(logic::Value::of(10, 4), logic::TableBase::Binary) == "1010", "binary cell");
	check(logic::cellText(logic::Value::x(4), logic::TableBase::Hex) == "X", "unknown cell");
}

// 16 input bits: 65 536 rows of an 8-bit adder, in reasonable time
void largest() {
	nlohmann::json doc = {
	    {"format", "logicsim"},
	    {"version", 1},
	    {"circuit",
	     {{"name", "Adder"},
	      {"components",
	       {{{"id", 1}, {"type", "input_pin"}, {"x", 2}, {"y", 2}, {"label", "A"}, {"props", {{"width", 8}}}},
	        {{"id", 2}, {"type", "input_pin"}, {"x", 2}, {"y", 6}, {"label", "B"}, {"props", {{"width", 8}}}},
	        {{"id", 3}, {"type", "adder"}, {"x", 14}, {"y", 2}, {"props", {{"width", 8}}}},
	        {{"id", 4}, {"type", "probe"}, {"x", 22}, {"y", 2}, {"label", "S"}, {"props", {{"width", 8}}}}}},
	      {"wires",
	       {{{"from", {1, "out"}}, {"to", {3, "A"}}},
	        {{"from", {2, "out"}}, {"to", {3, "B"}}},
	        {{"from", {3, "S"}}, {"to", {4, "in"}}}}}}}};
	logic::LoadResult loaded = logic::loadDocument(doc.dump());
	check(loaded.ok, "the adder loads: " + loaded.error);
	auto start = std::chrono::steady_clock::now();
	logic::TruthTable table = logic::truthTable(loaded.document.main, loaded.document.library);
	auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start)
	              .count();
	check(table.error.empty() && table.rows.size() == 65536, "65 536 rows (" + table.error + ")");
	bool sums = table.rows.size() == 65536;
	for (std::uint32_t row = 0; sums && row < 65536; row++) {
		sums = table.rows[row].outputs[0].fullyKnown() &&
		       table.rows[row].outputs[0].bits == ((row >> 8) + (row & 255)) % 256;
	}
	check(sums, "every row adds up");
	check(logic::expressions(table).empty(), "no expressions for buses");
	check(ms < 5000, std::format("made in {} ms", ms));
}

} // namespace

int main() {
	sharedCases();
	everyFunction();
	selection();
	formats();
	largest();
	return test::report("truthtable_test");
}
