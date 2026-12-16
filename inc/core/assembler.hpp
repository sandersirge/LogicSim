#pragma once

// An assembler (and disassembler) for the tiny computer of examples/cpu.json: it turns a program
// as text into the words of its program ROM.
//
// A word is 12 bits: the opcode in bits 8-11, the operand (a number n or an address a) in bits 0-7.
// Syntax, one instruction per line:
//   loop:  ADD 1      ; a label, an instruction with its operand, a comment
//          JZ  done   ; jumps name a label (or an address)
//          .byte 0x123 ; a raw word
// Instruction names are not case sensitive, labels are. Numbers are decimal, 0x hex or 0b binary.
// A label stands for the address of the next word; it can be used before or after it is defined.
// The instruction set is also in tools/examples/cpu_isa.json (for make_cpu.py and the tests).
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace logic {

enum class Operand {
	None,    // OUT, HLT, NOP
	Number,  // LDI n
	Address, // ADD a, JMP a
};

struct Instruction {
	std::string_view name;
	Operand operand;
	std::string_view what; // "A = A + RAM[a]"
};

constexpr int WORD_BITS = 12;
constexpr int OPERAND_BITS = 8;

// The 16 instructions, in opcode order
std::span<const Instruction> instructionSet();

struct AssemblyError {
	int line = 0; // 1-based; 0 = the program as a whole
	std::string message;

	// "line 4: JZ needs an address"
	std::string text() const;
};

struct Assembly {
	std::vector<std::uint32_t> words; // empty when there are errors
	std::vector<int> lines;           // the source line of each word
	std::vector<AssemblyError> errors;

	bool ok() const { return errors.empty(); }
};

// Assembles a program for a ROM of `capacity` words
Assembly assemble(std::string_view source, std::size_t capacity = 256);

// One word as an instruction: "ADD 1", "OUT", or ".byte 0x123" for a word that is not one
std::string disassemble(std::uint32_t word);

// The ROM's contents as a listing, one word per line: "05: 401  ADD 1"
std::string listing(std::span<const std::uint32_t> words);

} // namespace logic
