#include "core/truth_table.hpp"

#include "core/compiler.hpp"
#include "core/simulator.hpp"

#include <algorithm>
#include <bit>
#include <format>
#include <map>
#include <set>

namespace logic {

namespace {

constexpr std::size_t SETTLE_BUDGET = 100'000;

bool isInput(Kind kind) {
	return kind == Kind::Switch || kind == Kind::Button || kind == Kind::InputPin;
}

bool isOutput(Kind kind) {
	return kind == Kind::Led || kind == Kind::OutputPin || kind == Kind::Probe || kind == Kind::HexDisplay;
}

bool storesValues(Kind kind) {
	switch (kind) {
	case Kind::SrLatch:
	case Kind::DLatch:
	case Kind::DFlipFlop:
	case Kind::JkFlipFlop:
	case Kind::TFlipFlop:
	case Kind::Register:
	case Kind::Counter:
	case Kind::Ram:
	case Kind::Clock:
		return true;
	default:
		return false;
	}
}

std::string columnName(const Component& c) {
	return c.label.empty() ? std::format("{} {}", info(c.kind).name, c.id) : c.label;
}

// --- Quine-McCluskey

struct Implicant {
	std::uint32_t value; // the bits that are fixed
	std::uint32_t mask;  // 1 = the bit is free (a dash)

	bool covers(std::uint32_t row) const { return (row & ~mask) == value; }
	friend auto operator<=>(const Implicant&, const Implicant&) = default;
};

std::vector<Implicant> primeImplicants(std::span<const std::uint32_t> terms) {
	std::set<Implicant> current;
	for (std::uint32_t t : terms) {
		current.insert({t, 0});
	}
	std::set<Implicant> primes;
	while (!current.empty()) {
		std::set<Implicant> next;
		std::set<Implicant> combined;
		for (auto a = current.begin(); a != current.end(); ++a) {
			for (auto b = std::next(a); b != current.end(); ++b) {
				std::uint32_t diff = a->value ^ b->value;
				if (a->mask == b->mask && std::popcount(diff) == 1) {
					next.insert({a->value & ~diff, a->mask | diff});
					combined.insert(*a);
					combined.insert(*b);
				}
			}
		}
		for (const Implicant& i : current) {
			if (!combined.contains(i)) {
				primes.insert(i);
			}
		}
		current = std::move(next);
	}
	return {primes.begin(), primes.end()};
}

// Fewest terms first, then fewest literals
int cost(std::span<const Implicant> cover, int n) {
	int literals = 0;
	for (const Implicant& i : cover) {
		literals += n - std::popcount(i.mask);
	}
	return static_cast<int>(cover.size()) * 64 + literals;
}

// The cheapest set of primes covering every one: the essential ones, then the rest searched
std::vector<Implicant> cover(std::vector<Implicant> primes, std::vector<std::uint32_t> ones, int n) {
	std::vector<Implicant> chosen;
	// Essential primes: the only one covering some term
	bool again = true;
	while (again && !ones.empty()) {
		again = false;
		for (std::uint32_t t : ones) {
			int count = 0;
			const Implicant* only = nullptr;
			for (const Implicant& p : primes) {
				if (p.covers(t)) {
					count++;
					only = &p;
				}
			}
			if (count == 1) {
				Implicant e = *only;
				chosen.push_back(e);
				std::erase_if(ones, [&](std::uint32_t r) { return e.covers(r); });
				std::erase(primes, e);
				again = true;
				break;
			}
		}
	}
	if (ones.empty()) {
		return chosen;
	}
	// The rest: only primes that cover something still open, then every subset by size (few are left
	// for 8 variables), or greedily when there are too many
	std::erase_if(primes, [&](const Implicant& p) {
		return std::ranges::none_of(ones, [&](std::uint32_t t) { return p.covers(t); });
	});
	auto covered = [&](std::uint32_t subset) {
		return std::ranges::all_of(ones, [&](std::uint32_t t) {
			for (size_t i = 0; i < primes.size(); i++) {
				if ((subset >> i & 1) && primes[i].covers(t)) {
					return true;
				}
			}
			return false;
		});
	};
	if (primes.size() <= 20) {
		std::vector<Implicant> best;
		int bestCost = -1;
		for (std::uint32_t subset = 1; subset < (1u << primes.size()); subset++) {
			if (!covered(subset)) {
				continue;
			}
			std::vector<Implicant> pick;
			for (size_t i = 0; i < primes.size(); i++) {
				if (subset >> i & 1) {
					pick.push_back(primes[i]);
				}
			}
			int c = cost(pick, n);
			if (bestCost < 0 || c < bestCost) {
				bestCost = c;
				best = std::move(pick);
			}
		}
		chosen.insert(chosen.end(), best.begin(), best.end());
		return chosen;
	}
	while (!ones.empty()) {
		auto most = std::ranges::max_element(primes, {}, [&](const Implicant& p) {
			return std::ranges::count_if(ones, [&](std::uint32_t t) { return p.covers(t); }) * 64 +
			       std::popcount(p.mask);
		});
		Implicant e = *most;
		chosen.push_back(e);
		std::erase_if(ones, [&](std::uint32_t r) { return e.covers(r); });
		primes.erase(most);
	}
	return chosen;
}

} // namespace

int TruthTable::inputBits() const {
	int bits = 0;
	for (const TruthColumn& c : inputs) {
		bits += c.width;
	}
	return bits;
}

TruthTable truthTable(const Circuit& circuit, const Library& library, std::span<const int> selection) {
	TruthTable table;
	std::vector<const Component*> ins, outs;
	auto selected = [&](const Component& c) { return std::ranges::find(selection, c.id) != selection.end(); };
	for (const Component& c : circuit.components) {
		if (isInput(c.kind)) {
			ins.push_back(&c);
		} else if (isOutput(c.kind)) {
			outs.push_back(&c);
		}
	}
	if (!selection.empty()) {
		auto keep = [&](std::vector<const Component*>& list) {
			if (std::ranges::any_of(list, [&](const Component* c) { return selected(*c); })) {
				std::erase_if(list, [&](const Component* c) { return !selected(*c); });
			}
		};
		keep(ins);
		keep(outs);
	}
	auto byPlace = [](const Component* a, const Component* b) {
		return std::pair{a->pos.y, a->pos.x} < std::pair{b->pos.y, b->pos.x};
	};
	std::ranges::sort(ins, byPlace);
	std::ranges::sort(outs, byPlace);
	for (const Component* c : ins) {
		table.inputs.push_back({c->id, columnName(*c), c->kind == Kind::InputPin ? c->props.width : 1});
	}
	for (const Component* c : outs) {
		int width = c->kind == Kind::Led ? 1 : c->kind == Kind::HexDisplay ? 4 : c->props.width;
		table.outputs.push_back({c->id, columnName(*c), width});
	}
	if (table.inputs.empty()) {
		table.error = "The circuit has no inputs: add switches, buttons or input pins";
		return table;
	}
	if (table.outputs.empty()) {
		table.error = "The circuit has no outputs: add LEDs, output pins or probes";
		return table;
	}
	if (table.inputBits() > TRUTH_TABLE_MAX_BITS) {
		table.error = std::format("The inputs have {} bits together; a table can have at most {} ({} rows)",
		                          table.inputBits(), TRUTH_TABLE_MAX_BITS, 1 << TRUTH_TABLE_MAX_BITS);
		return table;
	}

	Compiled compiled = compile(circuit, library);
	for (const Diagnostic& d : compiled.diagnostics) {
		if (d.error) {
			table.error = "Fix the problems in the circuit first: " + d.message;
			return table;
		}
	}
	table.sequential =
	    std::ranges::any_of(compiled.netlist.prims, [](const Prim& p) { return storesValues(p.kind); });
	Simulator sim(compiled.netlist);
	std::vector<int> prims, nets;
	for (const TruthColumn& c : table.inputs) {
		prims.push_back(compiled.prim(c.component));
	}
	for (const TruthColumn& c : table.outputs) {
		nets.push_back(compiled.net(c.component, 0));
	}
	// The inputs that are not columns keep the value they have in the circuit
	for (const Component& c : circuit.components) {
		if (isInput(c.kind) &&
		    std::ranges::none_of(table.inputs, [&](const TruthColumn& t) { return t.component == c.id; })) {
			int prim = compiled.prim(c.id);
			if (prim >= 0) {
				sim.setSource(prim, Value::of(c.props.value, sim.prim(prim).source.width));
			}
		}
	}

	int bits = table.inputBits();
	for (std::uint32_t row = 0; row < (1u << bits); row++) {
		TruthRow r;
		int shift = bits;
		for (size_t i = 0; i < table.inputs.size(); i++) {
			shift -= table.inputs[i].width;
			std::uint32_t v = row >> shift & widthMask(table.inputs[i].width);
			r.inputs.push_back(v);
			if (prims[i] >= 0) {
				sim.setSource(prims[i], Value::of(v, table.inputs[i].width));
			}
		}
		r.settled = sim.settle(SETTLE_BUDGET) == SettleResult::Stable;
		for (size_t k = 0; k < nets.size(); k++) {
			r.outputs.push_back(nets[k] >= 0 ? sim.value(nets[k]) : Value::x(table.outputs[k].width));
		}
		table.rows.push_back(std::move(r));
	}
	return table;
}

std::string minimise(int n, std::span<const std::uint32_t> ones, std::span<const std::uint32_t> dontCares,
                     std::span<const std::string> names) {
	if (ones.empty()) {
		return "0";
	}
	std::vector<std::uint32_t> terms(ones.begin(), ones.end());
	terms.insert(terms.end(), dontCares.begin(), dontCares.end());
	std::vector<Implicant> chosen =
	    cover(primeImplicants(terms), std::vector<std::uint32_t>(ones.begin(), ones.end()), n);
	// Terms in the order of the variables: A before A' before a term without A, then B and so on
	auto rank = [&](const Implicant& i, int v) {
		std::uint32_t bit = 1u << (n - 1 - v);
		return (i.mask & bit) ? 2 : (i.value & bit) ? 0 : 1;
	};
	std::ranges::sort(chosen, [&](const Implicant& a, const Implicant& b) {
		for (int v = 0; v < n; v++) {
			if (rank(a, v) != rank(b, v)) {
				return rank(a, v) < rank(b, v);
			}
		}
		return false;
	});
	std::string text;
	for (const Implicant& i : chosen) {
		std::string term;
		for (int v = 0; v < n; v++) {
			std::uint32_t bit = 1u << (n - 1 - v);
			if (i.mask & bit) {
				continue;
			}
			term += (term.empty() ? "" : "·") + names[static_cast<size_t>(v)] + ((i.value & bit) ? "" : "'");
		}
		if (term.empty()) {
			return "1";
		}
		text += (text.empty() ? "" : " + ") + term;
	}
	return text;
}

std::vector<std::string> expressions(const TruthTable& table) {
	std::vector<std::string> result;
	int n = static_cast<int>(table.inputs.size());
	if (table.rows.empty() || n > TRUTH_TABLE_MAX_TERMS ||
	    std::ranges::any_of(table.inputs, [](const TruthColumn& c) { return c.width != 1; })) {
		return result;
	}
	std::vector<std::string> names;
	for (const TruthColumn& c : table.inputs) {
		names.push_back(c.name);
	}
	for (size_t k = 0; k < table.outputs.size(); k++) {
		if (table.outputs[k].width != 1) {
			continue;
		}
		std::vector<std::uint32_t> ones, dontCares;
		for (std::uint32_t row = 0; row < table.rows.size(); row++) {
			const TruthRow& r = table.rows[row];
			Value v = r.outputs[k];
			if (!r.settled || !v.fullyKnown()) {
				dontCares.push_back(row);
			} else if (v.bits & 1) {
				ones.push_back(row);
			}
		}
		result.push_back(table.outputs[k].name + " = " + minimise(n, ones, dontCares, names));
	}
	return result;
}

std::string cellText(Value value, TableBase base) {
	if (!value.fullyKnown() && (base != TableBase::Binary || value.isX())) {
		return "X";
	}
	switch (base) {
	case TableBase::Binary:
		return value.binary();
	case TableBase::Hex:
		return std::format("{:X}", value.bits);
	case TableBase::Decimal:
		return std::to_string(value.bits);
	}
	return {};
}

std::string formatTable(const TruthTable& table, TableFormat format, TableBase base) {
	std::vector<std::string> header;
	for (const TruthColumn& c : table.inputs) {
		header.push_back(c.name);
	}
	for (const TruthColumn& c : table.outputs) {
		header.push_back(c.name);
	}
	std::vector<std::vector<std::string>> cells;
	for (const TruthRow& r : table.rows) {
		std::vector<std::string> line;
		for (size_t i = 0; i < r.inputs.size(); i++) {
			line.push_back(cellText(Value::of(r.inputs[i], table.inputs[i].width), base));
		}
		for (Value v : r.outputs) {
			line.push_back(r.settled ? cellText(v, base) : "~");
		}
		cells.push_back(std::move(line));
	}
	auto quoted = [](const std::string& s) -> std::string {
		if (s.find_first_of(",\"\n") == std::string::npos) {
			return s;
		}
		std::string q = "\"";
		for (char ch : s) {
			q += ch == '"' ? std::string("\"\"") : std::string(1, ch);
		}
		return q + "\"";
	};
	std::string text;
	size_t split = table.inputs.size();
	if (format == TableFormat::Csv) {
		cells.insert(cells.begin(), header);
		for (const auto& line : cells) {
			for (size_t i = 0; i < line.size(); i++) {
				text += (i ? "," : "") + quoted(line[i]);
			}
			text += "\n";
		}
		return text;
	}
	std::vector<size_t> widths(header.size());
	for (size_t i = 0; i < header.size(); i++) {
		widths[i] = header[i].size();
		for (const auto& line : cells) {
			widths[i] = std::max(widths[i], line[i].size());
		}
	}
	auto row = [&](const std::vector<std::string>& line) {
		std::string out = format == TableFormat::Markdown ? "|" : "";
		for (size_t i = 0; i < line.size(); i++) {
			std::string cell = line[i] + std::string(widths[i] - line[i].size(), ' ');
			if (format == TableFormat::Markdown) {
				out += " " + cell + " |";
			} else {
				out += (i == 0 ? "" : i == split ? " | " : "  ") + cell;
			}
		}
		while (format == TableFormat::Text && out.ends_with(' ')) {
			out.pop_back();
		}
		return out + "\n";
	};
	text += row(header);
	if (format == TableFormat::Markdown) {
		text += "|";
		for (size_t w : widths) {
			text += std::string(w + 2, '-') + "|";
		}
		text += "\n";
	}
	for (const auto& line : cells) {
		text += row(line);
	}
	return text;
}

} // namespace logic
