// Tri-state outputs and shared buses: the value Z, resolving a wire with several drivers, conflicts,
// pull-ups and pull-downs, RAM and ROM output enables, and the timing of a hand-over.
#include "bench.hpp"

#include <algorithm>
#include <array>

using namespace test;

namespace {

bool hasError(const Compiled& c, std::string_view text) {
	return std::ranges::any_of(c.diagnostics, [&](const Diagnostic& d) {
		return d.error && d.message.find(text) != std::string::npos;
	});
}

// 0, 1, X and Z as 1-bit values, and their names
const std::array<Value, 4> ONE_BIT = {Value::of(0, 1), Value::of(1, 1), Value::x(1), Value::z(1)};
constexpr std::array<char, 4> NAMES = {'0', '1', 'X', 'Z'};

void testValues() {
	check(Value::z(4).binary() == "ZZZZ", "Z prints as Z");
	check(Value::z(8).hex() == "Z" && Value::z(8).decimal() == "Z", "a Z bus has no number");
	Value half{0b0001, 0b0011, 4, 0b1100};
	check(half.binary() == "ZZ01", "partly Z");
	check(half.read() == Value::make(1, 3, 4) && !half.read().anyZ(), "read() turns Z into X");
	check(Value::z(1) != Value::x(1), "Z and X differ");
	check(logicNot(Value::z(1).read()).isX(), "a gate reads Z as X");
}

void testResolvePairs() {
	// Rows and columns: 0, 1, X, Z
	const char expected[4][4] = {
	    {'0', 'X', 'X', '0'},
	    {'X', '1', 'X', '1'},
	    {'X', 'X', 'X', 'X'},
	    {'0', '1', 'X', 'Z'},
	};
	for (int a = 0; a < 4; a++) {
		for (int b = 0; b < 4; b++) {
			std::array<Value, 2> drivers = {ONE_BIT[static_cast<size_t>(a)], ONE_BIT[static_cast<size_t>(b)]};
			std::uint32_t clash = 0;
			Value r = resolve(drivers, 0, 1, &clash);
			char got = r.binary()[0];
			check(got == expected[a][b],
			      std::format("{} with {} gives {} (got {})", NAMES[static_cast<size_t>(a)],
			                  NAMES[static_cast<size_t>(b)], expected[a][b], got));
			bool conflict = (a == 0 && b == 1) || (a == 1 && b == 0);
			check((clash != 0) == conflict,
			      std::format("{} with {}: conflict {}", NAMES[static_cast<size_t>(a)],
			                  NAMES[static_cast<size_t>(b)], conflict));
		}
	}
	// Bit by bit on a bus: one driver has the low half, the other the high half
	std::array<Value, 2> halves = {Value{0x5, 0xF, 8, 0xF0}, Value{0xA0, 0xF0, 8, 0x0F}};
	check(resolve(halves, 0, 8) == Value::of(0xA5, 8), "two drivers can share a bus bit by bit");
	check(resolve({}, 0, 4) == Value::z(4), "no drivers: Z");
}

void testPulls() {
	for (int a = 0; a < 4; a++) {
		std::array<Value, 1> one = {ONE_BIT[static_cast<size_t>(a)]};
		Value up = resolve(one, 1, 1), down = resolve(one, -1, 1);
		Value same = a == 3 ? Value::of(1, 1) : ONE_BIT[static_cast<size_t>(a)];
		check(up == same, std::format("pull-up with {}", NAMES[static_cast<size_t>(a)]));
		check(down == (a == 3 ? Value::of(0, 1) : ONE_BIT[static_cast<size_t>(a)]),
		      std::format("pull-down with {}", NAMES[static_cast<size_t>(a)]));
	}
	std::array<Value, 1> half = {Value{0x3, 0xF, 8, 0xF0}};
	check(resolve(half, 1, 8) == Value::of(0xF3, 8), "a pull-up fills only the bits nobody drives");
}

// Four 8-bit tri-state buffers on one bus, each with its own value and enable
struct FourOnABus {
	Bench b;
	std::array<int, 4> value{}, enable{}, buffer{};
	int bus = 0;

	explicit FourOnABus(int pull = 0, std::array<int, 4> delays = {1, 1, 1, 1}) {
		bus = b.output(8, "bus");
		for (int i = 0; i < 4; i++) {
			value[i] = b.input(8);
			enable[i] = b.input(1);
			Props p = defaultProps(Kind::TriState);
			p.width = 8;
			p.delay = delays[static_cast<size_t>(i)];
			buffer[i] = b.add(Kind::TriState, p);
			b.wire(value[i], "out", buffer[i], "in");
			b.wire(enable[i], "out", buffer[i], "EN");
			b.wire(buffer[i], "out", bus, "in");
		}
		if (pull != 0) {
			Props p = defaultProps(pull > 0 ? Kind::PullUp : Kind::PullDown);
			p.width = 8;
			int part = b.add(pull > 0 ? Kind::PullUp : Kind::PullDown, p);
			b.wire(part, "out", bus, "in");
		}
		b.build();
		for (int i = 0; i < 4; i++) {
			b.set(value[i], 0x11u * static_cast<std::uint32_t>(i + 1));
			b.set(enable[i], 0);
		}
		b.settle();
	}
	void only(int who) {
		for (int i = 0; i < 4; i++) {
			b.set(enable[i], i == who ? 1 : 0);
		}
	}
	int busNet() { return b.compiled.net(bus, 0); }
};

void testTakingTurns() {
	FourOnABus f;
	check(f.b.read(f.bus) == Value::z(8), "nobody drives the bus: Z");
	for (int i = 0; i < 4; i++) {
		f.only(i);
		f.b.settle();
		check(f.b.get(f.bus) == 0x11u * static_cast<std::uint32_t>(i + 1),
		      std::format("driver {} has the bus", i));
		check(f.b.sim.conflicts().empty(), "no conflict while one drives");
	}
	// Two at once with different values
	f.b.set(f.enable[0], 1);
	f.b.settle();
	// 0x11 and 0x44: the bits where they differ are X and in conflict
	check(f.b.read(f.bus) == Value::make(0, 0xAA, 8), "two different values: X where they differ");
	check(f.b.sim.conflict(f.busNet()) == 0x55 && f.b.sim.conflicts() == std::vector<int>{f.busNet()},
	      "and a conflict on those bits");
	// Two at once with the same value
	f.b.set(f.value[0], 0x44);
	f.b.settle();
	check(f.b.get(f.bus) == 0x44 && f.b.sim.conflicts().empty(), "two equal values agree");
	// An unknown enable
	f.only(-1);
	f.b.sim.setSource(f.b.compiled.prim(f.enable[2]), Value::x(1));
	f.b.settle();
	check(f.b.read(f.bus).isX(), "an unknown enable makes the bus unknown");
}

void testPulledBus() {
	FourOnABus down(-1), up(1);
	check(down.b.get(down.bus) == 0, "pull-down: an idle bus reads 0");
	check(up.b.get(up.bus) == 0xFF, "pull-up: an idle bus reads all 1s");
	up.only(1);
	up.b.settle();
	check(up.b.get(up.bus) == 0x22, "a driver wins over the pull-up");

	// A pull on a wire nothing else drives, and a gate reading an undriven bus
	Bench b;
	int pull = b.add(Kind::PullUp), led = b.output(1);
	b.wire(pull, "out", led, "in");
	b.build();
	b.settle();
	check(b.get(led) == 1, "a lone pull-up gives 1");

	Bench g;
	int en = g.input(1), d = g.input(1), t = g.add(Kind::TriState), n = g.gate(Kind::Not), o = g.output(1);
	g.wire(d, "out", t, "in");
	g.wire(en, "out", t, "EN");
	g.wire(t, "out", n, "in");
	g.wire(n, "out", o, "in");
	g.build();
	g.set(en, 0);
	g.set(d, 1);
	g.settle();
	check(g.at(t, "out") == Value::z(1) && g.read(o).isX(), "a gate reads a Z wire as X");
	g.set(en, 1);
	g.settle();
	check(g.get(o) == 0, "and the real value once it is driven");
}

void testHandOver() {
	// Driver 0 lets go after 1 tick, driver 1 takes over after 3: Z in between, no conflict
	FourOnABus f(0, {1, 3, 1, 1});
	f.only(0);
	f.b.settle();
	f.only(1);
	Tick t = f.b.sim.now();
	f.b.sim.advance(1);
	check(f.b.get(f.bus) == 0x11, "before the delay the old driver still has it");
	f.b.sim.advance(1);
	check(f.b.read(f.bus) == Value::z(8), std::format("from tick {} nobody drives it", t + 1));
	f.b.sim.advance(2);
	check(f.b.get(f.bus) == 0x22, "after 3 ticks the new driver has it");
	check(f.b.sim.conflicts().empty(), "no conflict during the hand-over");

	// The other way round: the new one is faster, so both drive it for a moment
	FourOnABus g(0, {3, 1, 1, 1});
	g.only(0);
	g.b.settle();
	g.only(1);
	g.b.sim.advance(2);
	check(!g.b.read(g.bus).fullyKnown() && g.b.sim.conflict(g.busNet()) == 0x33,
	      "overlapping drivers clash for a moment");
	g.b.settle();
	check(g.b.get(g.bus) == 0x22 && g.b.sim.conflicts().empty(), "then the new driver has it");
}

void testErrors() {
	{
		Bench b;
		int x = b.input(), t = b.add(Kind::TriState), o = b.output();
		b.wire(x, "out", o, "in");
		b.wire(t, "out", o, "in");
		check(!b.build(true) && hasError(b.compiled, "Only tri-state outputs"),
		      "an ordinary output may not share a wire with a tri-state one");
	}
	{
		Bench b;
		int up = b.add(Kind::PullUp), down = b.add(Kind::PullDown), o = b.output();
		b.wire(up, "out", o, "in");
		b.wire(down, "out", o, "in");
		check(!b.build(true) && hasError(b.compiled, "both a pull-up and a pull-down"),
		      "pull-up and pull-down clash");
	}
	{
		Bench b;
		int t1 = b.add(Kind::TriState), t2 = b.add(Kind::TriState), o = b.output();
		b.wire(t1, "out", o, "in");
		b.wire(t2, "out", o, "in");
		check(b.build(), "two tri-state outputs may share a wire");
	}
}

void testMemoryOutputEnable() {
	// Two ROMs on one data bus, chosen by their OE
	Bench b;
	Props p = defaultProps(Kind::Rom);
	p.addressBits = 2;
	p.data = {1, 2, 3, 4};
	int r1 = b.add(Kind::Rom, p);
	p.data = {9, 10, 11, 12};
	int r2 = b.add(Kind::Rom, p);
	int a = b.input(2), oe1 = b.input(1), oe2 = b.input(1), bus = b.output(4);
	for (int r : {r1, r2}) {
		b.wire(a, "out", r, "A");
		b.wire(r, "Q", bus, "in");
	}
	b.wire(oe1, "out", r1, "OE");
	b.wire(oe2, "out", r2, "OE");
	b.build();
	b.set(a, 2);
	b.set(oe1, 1);
	b.set(oe2, 0);
	b.settle();
	check(b.get(bus) == 3, "ROM 1 drives the bus");
	b.set(oe1, 0);
	b.set(oe2, 1);
	b.settle();
	check(b.get(bus) == 11, "ROM 2 drives the bus");
	b.set(oe2, 0);
	b.settle();
	check(b.read(bus) == Value::z(4), "neither: Z");

	// RAM: OE off gives Z, unconnected OE drives as before
	Bench m;
	Props rp = defaultProps(Kind::Ram);
	rp.addressBits = 2;
	int ram = m.add(Kind::Ram, rp), addr = m.input(2), oe = m.input(1), q = m.output(4);
	int ram2 = m.add(Kind::Ram, rp), q2 = m.output(4);
	m.wire(addr, "out", ram, "A");
	m.wire(oe, "out", ram, "OE");
	m.wire(ram, "Q", q, "in");
	m.wire(addr, "out", ram2, "A");
	m.wire(ram2, "Q", q2, "in");
	m.build();
	m.set(addr, 1);
	m.set(oe, 0);
	m.settle();
	check(m.read(q) == Value::z(4), "RAM with OE 0 lets go");
	check(m.get(q2) == 0, "RAM without OE wired drives its output");
	m.set(oe, 1);
	m.settle();
	check(m.get(q) == 0, "RAM with OE 1 drives");
}

void testCarryOver() {
	FourOnABus f;
	f.only(2);
	f.b.settle();
	// An edit recompiles from the circuit, which has the input pins' values
	for (int i = 0; i < 4; i++) {
		f.b.doc.main.find(f.enable[static_cast<size_t>(i)])->props.value = i == 2 ? 1 : 0;
		f.b.doc.main.find(f.value[static_cast<size_t>(i)])->props.value =
		    0x11u * static_cast<std::uint32_t>(i + 1);
	}
	Compiled again = compile(f.b.doc.main, f.b.doc.library);
	Simulator next(again.netlist);
	next.carryOver(f.b.sim);
	next.settle();
	check(next.value(again.net(f.bus, 0)) == Value::of(0x33, 8), "an edited circuit keeps the bus value");
}

} // namespace

int main() {
	testValues();
	testResolvePairs();
	testPulls();
	testTakingTurns();
	testPulledBus();
	testHandOver();
	testErrors();
	testMemoryOutputEnable();
	testCarryOver();
	return report("bus_test");
}
