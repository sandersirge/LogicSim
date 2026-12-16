#pragma once

// Truth tables of a circuit: every combination of its inputs (switches, buttons, input pins), the
// circuit settled after each, and the values of its outputs (LEDs, output pins, probes, hex
// digits). For one-bit inputs and outputs it also finds the simplest sum-of-products expression
// of each output (Quine-McCluskey), e.g. "Y = A·B' + A'·B".
#include "core/circuit.hpp"
#include "core/value.hpp"

#include <cstdint>
#include <span>
#include <string>
#include <vector>

namespace logic {

constexpr int TRUTH_TABLE_MAX_BITS = 16; // at most 65 536 rows
constexpr int TRUTH_TABLE_MAX_TERMS = 8; // expressions for up to 8 one-bit inputs

struct TruthColumn {
	int component = -1;
	std::string name; // the label, or "Switch 3" (kind and id) without one
	int width = 1;
};

struct TruthRow {
	std::vector<std::uint32_t> inputs;
	std::vector<Value> outputs;
	bool settled = true; // false: the circuit oscillates with these inputs
};

struct TruthTable {
	std::vector<TruthColumn> inputs;  // top to bottom, then left to right; the first is the high bit
	std::vector<TruthColumn> outputs; // in the same order
	std::vector<TruthRow> rows;       // every combination, counting up
	std::string error;                // why there is no table ("" when there is one)
	bool sequential = false;          // it stores values: the outputs can depend on the earlier rows

	int inputBits() const;
};

// The table of a circuit (the main one or a chip's inside). With a selection only the selected
// inputs and outputs are columns (if it has any of each); the other inputs keep their value.
TruthTable truthTable(const Circuit& circuit, const Library& library, std::span<const int> selection = {});

// "Y = A·B' + A'·B" for every one-bit output, when every input is one bit and there are at most
// TRUTH_TABLE_MAX_TERMS of them; unknown and unsettled rows may be either. Empty otherwise.
std::vector<std::string> expressions(const TruthTable& table);

// The simplest sum of products of a function of n variables (names[0] is the high bit of a row
// number): ones and dontCares are row numbers. "0" and "1" for the constants.
std::string minimise(int n, std::span<const std::uint32_t> ones, std::span<const std::uint32_t> dontCares,
                     std::span<const std::string> names);

enum class TableBase { Binary, Hex, Decimal };
enum class TableFormat { Text, Markdown, Csv };

// One value as the table shows it: "0101", "5", "0x5"; X bits as "X"
std::string cellText(Value value, TableBase base);

// The whole table to copy: aligned text, a Markdown table or CSV
std::string formatTable(const TruthTable& table, TableFormat format, TableBase base);

} // namespace logic
