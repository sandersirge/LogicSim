// Golden traces for the web version: every example is run for TICKS ticks from power-on, and every
// change on the input pins of its displays, LEDs, probes and output pins is recorded as
// [tick, component id, pin, value in binary]. The web engine's tests compute the same and compare
// with web/engine-tests/traces.json, so the two engines cannot drift apart.
//
// This test fails when the file is out of date; LOGICSIM_WRITE_TRACES=1 writes it.
#include "check.hpp"
#include "core/compiler.hpp"
#include "core/json_io.hpp"
#include "core/simulator.hpp"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <map>
#include <sstream>

using namespace logic;
using test::check;

namespace {

constexpr int TICKS = 3000;

bool watched(Kind kind) {
	return kind == Kind::Led || kind == Kind::Probe || kind == Kind::OutputPin || kind == Kind::HexDisplay ||
	       kind == Kind::SevenSegment;
}

nlohmann::json trace(const Document& doc) {
	Compiled compiled = compile(doc.main, doc.library);
	Simulator sim(compiled.netlist);
	std::map<std::pair<int, int>, std::string> last;
	nlohmann::json changes = nlohmann::json::array();
	for (int tick = 0; tick < TICKS; tick++) {
		sim.advance(1, 1'000'000);
		for (const Component& c : doc.main.components) {
			if (!watched(c.kind)) {
				continue;
			}
			const std::vector<int>& nets = compiled.pinNets.at(c.id);
			for (size_t pin = 0; pin < nets.size(); pin++) {
				std::string value = nets[pin] >= 0 ? sim.value(nets[pin]).binary() : "";
				auto key = std::make_pair(c.id, static_cast<int>(pin));
				auto it = last.find(key);
				if (it == last.end() || it->second != value) {
					last[key] = value;
					changes.push_back({tick, c.id, static_cast<int>(pin), value});
				}
			}
		}
	}
	return changes;
}

} // namespace

int main() {
	std::vector<std::filesystem::path> files;
	for (const auto& entry : std::filesystem::directory_iterator(LOGICSIM_EXAMPLES_DIR)) {
		if (entry.path().extension() == ".json") {
			files.push_back(entry.path());
		}
	}
	std::ranges::sort(files);
	nlohmann::json traces = nlohmann::json::object();
	for (const std::filesystem::path& file : files) {
		LoadResult loaded = loadFile(file);
		if (!check(loaded.ok, file.filename().string() + " loads")) {
			continue;
		}
		traces[file.filename().string()] = trace(loaded.document);
	}
	nlohmann::json all = {{"ticks", TICKS}, {"examples", traces}};
	std::string text = all.dump() + "\n";

	std::filesystem::path target = LOGICSIM_TRACES_FILE;
	const char* write = std::getenv("LOGICSIM_WRITE_TRACES");
	if (write != nullptr && std::string(write) == "1") {
		std::ofstream(target, std::ios::binary) << text;
		std::cout << "wrote " << target.string() << '\n';
	} else {
		std::ifstream in(target, std::ios::binary);
		std::stringstream current;
		current << in.rdbuf();
		check(current.str() == text, "web/engine-tests/traces.json is up to date (run this test with "
		                             "LOGICSIM_WRITE_TRACES=1 after changing the engine or an example)");
	}
	check(traces.size() >= 10, "every example traced");
	return test::report("trace_test");
}
