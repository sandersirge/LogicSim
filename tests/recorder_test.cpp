// The simulator's recording of watched nets (the timing diagram): the cases in
// recorder_cases.json (shared with the web version's tests), the history limit, reset, and
// keeping the history over a recompile.
#include "check.hpp"
#include "core/compiler.hpp"
#include "core/json_io.hpp"
#include "core/simulator.hpp"
#include "core/timing.hpp"

#include <nlohmann/json.hpp>

#include <filesystem>
#include <format>
#include <fstream>
#include <sstream>

using test::check;
using namespace logic;

namespace {

const std::filesystem::path ROOT = LOGICSIM_SOURCE_DIR;

nlohmann::json readJson(const std::filesystem::path& path) {
	std::ifstream file(path, std::ios::binary);
	std::stringstream text;
	text << file.rdbuf();
	return nlohmann::json::parse(text.str());
}

const Component* byLabel(const Circuit& circuit, const std::string& label) {
	for (const Component& c : circuit.components) {
		if (c.label == label) {
			return &c;
		}
	}
	return nullptr;
}

// "A.out" -> its net
int netOf(const Document& doc, const Compiled& compiled, const std::string& signal) {
	size_t dot = signal.find('.');
	const Component* c = byLabel(doc.main, signal.substr(0, dot));
	if (c == nullptr) {
		return -1;
	}
	return compiled.net(c->id, specOf(*c, doc.library).pinIndex(signal.substr(dot + 1)));
}

std::string text(const History& h) {
	std::string out;
	for (const Change& c : h.changes) {
		out += std::format("[{}, {}] ", c.tick, c.value.binary());
	}
	return out;
}

void sharedCases() {
	nlohmann::json cases = readJson(ROOT / "tests" / "recorder_cases.json");
	for (const nlohmann::json& c : cases["cases"]) {
		std::string name = c["name"];
		LoadResult loaded = loadDocument(c["document"].dump());
		check(loaded.ok, name + ": loads");
		Compiled compiled = compile(loaded.document.main, loaded.document.library);
		Simulator sim(compiled.netlist);
		std::map<std::string, int> nets;
		for (const auto& [signal, _] : c["expect"].items()) {
			nets[signal] = netOf(loaded.document, compiled, signal);
			check(nets[signal] >= 0, name + ": " + signal + " found");
			sim.watch(nets[signal]);
		}
		for (const nlohmann::json& step : c["steps"]) {
			sim.advance(step["at"].get<Tick>() - sim.now());
			for (const auto& [label, value] : step["set"].items()) {
				const Component* comp = byLabel(loaded.document.main, label);
				int prim = compiled.prim(comp->id);
				sim.setSource(prim, Value::of(value.get<std::uint32_t>(), sim.prim(prim).source.width));
			}
		}
		sim.advance(c["until"].get<Tick>() - sim.now());
		for (const auto& [signal, expected] : c["expect"].items()) {
			std::string want;
			for (const nlohmann::json& change : expected) {
				want += std::format("[{}, {}] ", change[0].get<Tick>(), change[1].get<std::string>());
			}
			const History* h = sim.history(nets[signal]);
			std::string got = h != nullptr ? text(*h) : "(not watched)";
			check(got == want, std::format("{}: {}\n  want {}\n  got  {}", name, signal, want, got));
		}
	}
}

// A clock with a short history: the oldest changes go, the newest stay
void limits() {
	Circuit c;
	int clock = c.add(Kind::Clock, 0, 0);
	c.find(clock)->props.period = 2;
	Compiled compiled = compile(c, Library{});
	Simulator sim(compiled.netlist);
	int net = compiled.net(clock, 0);
	sim.watch(net, 10);
	sim.advance(100);
	const History* h = sim.history(net);
	check(h != nullptr && h->truncated, "a full history drops its oldest changes");
	check(h != nullptr && h->changes.size() <= 10 && h->changes.back().tick == 99,
	      std::format("it keeps the newest ({} kept, the last at {})", h ? h->changes.size() : 0,
	                  h && !h->changes.empty() ? h->changes.back().tick : 0));
	check(h != nullptr && h->at(99, 1).bits == 1 && h->at(98, 1).bits == 0, "the value at a tick");

	sim.reset();
	h = sim.history(net);
	check(h != nullptr && !h->truncated && h->changes.size() == 1 && h->changes[0].tick == 0 &&
	          h->changes[0].value.isX(),
	      "reset starts the history again: " + (h ? text(*h) : std::string()));
	sim.advance(5);
	check(sim.history(net)->changes.size() == 5,
	      "and it records again (a change every tick): " + text(*sim.history(net)));
	sim.unwatch(net);
	check(sim.history(net) == nullptr && !sim.watching(net), "unwatch forgets it");
}

// After an edit, the recompiled circuit continues: a net that is still there keeps its history
void recompile() {
	Circuit c;
	int sw = c.add(Kind::Switch, 0, 0);
	int buf = c.add(Kind::Buffer, 4, 0);
	connect(c, Library{}, sw, "out", buf, "in");
	Compiled compiled = compile(c, Library{});
	Simulator sim(compiled.netlist);
	int net = compiled.net(buf, 1);
	sim.watch(net);
	sim.advance(5);
	sim.setSource(compiled.prim(sw), Value::of(1, 1));
	sim.advance(5);
	std::string before = text(*sim.history(net));

	c.find(sw)->props.value = 1; // the switch was flipped in the circuit, as the editor does
	c.add(Kind::Led, 8, 0);
	connect(c, Library{}, buf, "out", c.components.back().id, "in");
	Compiled again = compile(c, Library{});
	Simulator next(again.netlist);
	next.carryOver(sim);
	int moved = again.net(buf, 1);
	check(next.watching(moved), "the recompiled circuit still watches the net");
	next.watch(moved); // the editor watches its signals again: that keeps the history
	next.settle();
	check(text(*next.history(moved)) == before, "and keeps its history: " + text(*next.history(moved)));
	next.setSource(again.prim(sw), Value::of(0, 1));
	next.advance(3);
	check(next.history(moved)->changes.back().tick == 11,
	      "and goes on recording: " + text(*next.history(moved)));
}

// The CSV export: a row per tick at which something changed
void csv() {
	History a{{{0, Value::of(0, 1)}, {3, Value::of(1, 1)}}, false};
	History bus{{{0, Value::x(8)}, {2, Value::of(42, 8)}}, false};
	TimingTrack tracks[] = {{"A", 1, &a}, {"Data, low", 8, &bus}, {"none", 1, nullptr}};
	std::string got = timingCsv(tracks, 10);
	check(got == "tick,A,\"Data, low\",none\n0,0,X,X\n2,0,2A,X\n3,1,2A,X\n", "CSV:\n" + got);
	check(timingCsv(tracks, 3) == "tick,A,\"Data, low\",none\n0,0,X,X\n2,0,2A,X\n", "up to the end tick");
	check(timingLabel(Value::make(1, 0, 1)) == "X" && timingLabel(Value::make(1, 1, 4)) == "X",
	      "partly known is X");
}

} // namespace

int main() {
	sharedCases();
	limits();
	recompile();
	csv();
	return test::report("recorder_test");
}
