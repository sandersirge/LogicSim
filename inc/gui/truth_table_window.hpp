#pragma once

// Tools > Truth table: the table of the circuit (or of the selected parts) in binary, hex or
// decimal, rows with a 1 highlighted, copy as text, Markdown or CSV, and the simplest expression
// of each one-bit output.
#include "core/truth_table.hpp"

#include <span>
#include <string>
#include <vector>

namespace gui {

class TruthTableWindow {
public:
	// Makes the table and shows the window; what says what it is of ("the selected parts", a name)
	void open(const logic::Circuit& circuit, const logic::Library& library, std::span<const int> selection,
	          std::string what);
	// Draws the window while it is open; true when the user asked to make the table again
	bool draw();
	bool isOpen() const { return open_; }

private:
	logic::TruthTable table_;
	std::vector<std::string> expressions_;
	std::string what_;
	logic::TableBase base_ = logic::TableBase::Binary;
	bool highlight_ = true;
	bool open_ = false;
	bool focus_ = false;
	std::string copied_; // "Copied as Markdown" after a copy
};

} // namespace gui
