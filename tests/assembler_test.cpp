// The tiny computer's assembler: the cases in assembler_cases.json (shared with the web version's
// tests), the instruction table against tools/examples/cpu_isa.json, the program in cpu.json, and
// disassembling and assembling again.
#include "check.hpp"
#include "core/assembler.hpp"
#include "core/json_io.hpp"

#include <nlohmann/json.hpp>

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

std::string joined(const std::vector<logic::AssemblyError>& errors) {
	std::string text;
	for (const logic::AssemblyError& e : errors) {
		text += e.text() + "\n";
	}
	return text;
}

void sharedCases() {
	nlohmann::json cases = readJson(ROOT / "tests" / "assembler_cases.json");
	for (const nlohmann::json& c : cases["cases"]) {
		std::string name = c["name"];
		logic::Assembly a =
		    logic::assemble(c["source"].get<std::string>(), c.value("capacity", std::size_t{256}));
		if (c.contains("words")) {
			check(a.ok(), name + ": assembles (" + joined(a.errors) + ")");
			check(a.words == c["words"].get<std::vector<std::uint32_t>>(), name + ": the words");
			check(a.lines.size() == a.words.size(), name + ": a line for each word");
		} else {
			std::string expected;
			for (const nlohmann::json& e : c["errors"]) {
				expected += e.get<std::string>() + "\n";
			}
			check(joined(a.errors) == expected, name + ": the errors\n" + joined(a.errors));
			check(a.words.empty(), name + ": no words when there are errors");
		}
	}
	for (const nlohmann::json& d : cases["disassemble"]) {
		check(logic::disassemble(d["word"].get<std::uint32_t>()) == d["text"].get<std::string>(),
		      "disassemble " + d["text"].get<std::string>());
	}
}

void instructionTable() {
	nlohmann::json isa = readJson(ROOT / "tools" / "examples" / "cpu_isa.json");
	auto set = logic::instructionSet();
	check(set.size() == isa["instructions"].size(), "16 instructions, as in cpu_isa.json");
	for (size_t i = 0; i < set.size() && i < isa["instructions"].size(); i++) {
		const nlohmann::json& j = isa["instructions"][i];
		const char* operand = set[i].operand == logic::Operand::None     ? "none"
		                      : set[i].operand == logic::Operand::Number ? "number"
		                                                                 : "address";
		check(set[i].name == j["name"].get<std::string>() && operand == j["operand"].get<std::string>() &&
		          set[i].what == j["what"].get<std::string>(),
		      std::format("instruction {} as in cpu_isa.json", i));
	}
}

void cpuExample() {
	logic::LoadResult loaded = logic::loadFile(ROOT / "examples" / "cpu.json");
	check(loaded.ok, "cpu.json loads");
	const logic::Component* rom = nullptr;
	for (const logic::Component& c : loaded.document.main.components) {
		if (c.kind == logic::Kind::Rom) {
			rom = &c;
		}
	}
	check(rom != nullptr && !rom->props.source.empty(), "the program ROM keeps its assembly source");
	if (rom == nullptr) {
		return;
	}
	logic::Assembly a = logic::assemble(rom->props.source, std::size_t{1} << rom->props.addressBits);
	check(a.ok(), "the Fibonacci program assembles (" + joined(a.errors) + ")");
	std::vector<std::uint32_t> words = a.words;
	words.resize(rom->props.data.size(), 0); // the ROM's other words are 0
	check(a.words.size() == 14 && words == rom->props.data, "it gives exactly the words in cpu.json");
	std::string text = logic::listing(rom->props.data);
	check(text.starts_with("00: 101  LDI 1\n01: 300  STA 0\n"), "the listing of the ROM:\n" + text);
}

// Every ROM that keeps its assembly (examples, lesson starts and solutions) holds what it assembles to
void savedSources() {
	int roms = 0;
	auto checkRoms = [&](const nlohmann::json& circuit, const std::string& where) {
		for (const nlohmann::json& c : circuit["components"]) {
			if (c.value("type", "") != "rom" || !c.contains("props") || !c["props"].contains("source")) {
				continue;
			}
			roms++;
			const nlohmann::json& props = c["props"];
			logic::Assembly a = logic::assemble(props["source"].get<std::string>(),
			                                    std::size_t{1} << props.value("addressBits", 4));
			auto data = props.value("data", std::vector<std::uint32_t>{});
			check(a.ok() && a.words == data,
			      where + ": the ROM holds its assembly (" + joined(a.errors) + ")");
		}
	};
	for (const auto& entry : std::filesystem::directory_iterator(ROOT / "examples")) {
		nlohmann::json doc = readJson(entry.path());
		checkRoms(doc["circuit"], entry.path().filename().string());
	}
	for (const auto& entry : std::filesystem::directory_iterator(ROOT / "lessons")) {
		nlohmann::json doc = readJson(entry.path());
		if (!doc.contains("steps")) {
			continue;
		}
		std::string name = entry.path().filename().string();
		checkRoms(doc["start"]["circuit"], name + " start");
		for (const nlohmann::json& step : doc["steps"]) {
			if (step.contains("solution")) {
				checkRoms(step["solution"]["circuit"], name + " " + step["title"].get<std::string>());
			}
		}
	}
	check(roms >= 5, std::format("ROMs with assembly found: {}", roms));
}

void roundTrip() {
	// Every 12-bit word, disassembled and assembled again, is the same word
	std::string source;
	std::vector<std::uint32_t> words;
	for (std::uint32_t w = 0; w < 4096; w++) {
		source += logic::disassemble(w) + "\n";
		words.push_back(w);
	}
	logic::Assembly a = logic::assemble(source, 4096);
	check(a.ok() && a.words == words, "disassemble then assemble gives every word back");
}

} // namespace

int main() {
	sharedCases();
	instructionTable();
	cpuExample();
	savedSources();
	roundTrip();
	return test::report("assembler_test");
}
