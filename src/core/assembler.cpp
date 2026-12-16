#include "core/assembler.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <format>
#include <map>
#include <optional>

namespace logic {

namespace {

constexpr std::array<Instruction, 16> INSTRUCTIONS{{
    {"NOP", Operand::None, "do nothing"},
    {"LDI", Operand::Number, "A = n"},
    {"LDA", Operand::Address, "A = RAM[a]"},
    {"STA", Operand::Address, "RAM[a] = A"},
    {"ADD", Operand::Address, "A = A + RAM[a]"},
    {"SUB", Operand::Address, "A = A - RAM[a]"},
    {"AND", Operand::Address, "A = A and RAM[a]"},
    {"OR", Operand::Address, "A = A or RAM[a]"},
    {"XOR", Operand::Address, "A = A xor RAM[a]"},
    {"ADDI", Operand::Number, "A = A + n"},
    {"SUBI", Operand::Number, "A = A - n"},
    {"JMP", Operand::Address, "go to a"},
    {"JZ", Operand::Address, "go to a if the last result was 0"},
    {"JC", Operand::Address, "go to a if the last result carried (or borrowed)"},
    {"OUT", Operand::None, "show A on the display"},
    {"HLT", Operand::None, "stop"},
}};

constexpr std::uint32_t OPERAND_MASK = (1u << OPERAND_BITS) - 1;
constexpr std::uint32_t WORD_MASK = (1u << WORD_BITS) - 1;
constexpr std::size_t MAX_ERRORS = 20;

std::string_view trim(std::string_view s) {
	while (!s.empty() && std::isspace(static_cast<unsigned char>(s.front()))) {
		s.remove_prefix(1);
	}
	while (!s.empty() && std::isspace(static_cast<unsigned char>(s.back()))) {
		s.remove_suffix(1);
	}
	return s;
}

std::string upper(std::string_view s) {
	std::string result(s);
	for (char& ch : result) {
		ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
	}
	return result;
}

bool isLabel(std::string_view s) {
	auto letter = [](char ch) { return std::isalpha(static_cast<unsigned char>(ch)) || ch == '_'; };
	return !s.empty() && letter(s[0]) && std::ranges::all_of(s, [&](char ch) {
		return letter(ch) || std::isdigit(static_cast<unsigned char>(ch));
	});
}

// "12", "0x1F", "0b101" (nullopt when it is not a number, or too big for 32 bits)
std::optional<std::uint64_t> parseNumber(std::string_view s) {
	int base = 10;
	if (s.size() > 2 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) {
		base = 16;
		s.remove_prefix(2);
	} else if (s.size() > 2 && s[0] == '0' && (s[1] == 'b' || s[1] == 'B')) {
		base = 2;
		s.remove_prefix(2);
	}
	std::uint64_t value = 0;
	auto [end, error] = std::from_chars(s.data(), s.data() + s.size(), value, base);
	if (s.empty() || error != std::errc{} || end != s.data() + s.size() || value > 0xFFFF'FFFFu) {
		return std::nullopt;
	}
	return value;
}

std::vector<std::string_view> words(std::string_view s) {
	std::vector<std::string_view> result;
	size_t i = 0;
	while (i < s.size()) {
		while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) {
			i++;
		}
		size_t start = i;
		while (i < s.size() && !std::isspace(static_cast<unsigned char>(s[i]))) {
			i++;
		}
		if (i > start) {
			result.push_back(s.substr(start, i - start));
		}
	}
	return result;
}

const char* operandName(Operand operand) {
	return operand == Operand::Number ? "a number" : "an address";
}

// A word still waiting for its operand (a label defined later)
struct Pending {
	std::size_t word;
	int line;
	std::string label;
	int bits;
};

} // namespace

std::span<const Instruction> instructionSet() {
	return INSTRUCTIONS;
}

std::string AssemblyError::text() const {
	return line > 0 ? std::format("line {}: {}", line, message) : message;
}

Assembly assemble(std::string_view source, std::size_t capacity) {
	Assembly result;
	std::map<std::string, std::pair<std::uint32_t, int>, std::less<>> labels; // name -> address, line
	std::vector<Pending> pending;
	auto error = [&](int line, std::string message) {
		if (result.errors.size() < MAX_ERRORS) {
			result.errors.push_back({line, std::move(message)});
		}
	};
	// The value of an operand: a number, or a label (resolved at the end if not known yet)
	auto operand = [&](std::string_view text, int line, int bits, std::size_t word) -> std::uint32_t {
		std::uint32_t limit = (1u << bits) - 1;
		if (std::optional<std::uint64_t> n = parseNumber(text)) {
			if (*n > limit) {
				error(line, std::format("{} does not fit in {} bits", text, bits));
			}
			return static_cast<std::uint32_t>(*n & limit);
		}
		if (!isLabel(text)) {
			error(line, std::format("'{}' is not a number or a label", text));
			return 0;
		}
		pending.push_back({word, line, std::string(text), bits});
		return 0;
	};

	int lineNumber = 0;
	size_t start = 0;
	while (start <= source.size()) {
		size_t end = source.find('\n', start);
		if (end == std::string_view::npos) {
			end = source.size();
		}
		std::string_view line = source.substr(start, end - start);
		start = end + 1;
		lineNumber++;
		if (size_t comment = line.find(';'); comment != std::string_view::npos) {
			line = line.substr(0, comment);
		}
		line = trim(line);

		// Labels: "loop:" (several may stand before one instruction)
		size_t colon;
		while ((colon = line.find(':')) != std::string_view::npos) {
			std::string_view name = trim(line.substr(0, colon));
			if (!isLabel(name)) {
				error(lineNumber, std::format("'{}' cannot be a label (use letters, digits and _, "
				                              "not starting with a digit)",
				                              name));
			} else if (auto it = labels.find(name); it != labels.end()) {
				error(lineNumber,
				      std::format("the label '{}' is already on line {}", name, it->second.second));
			} else {
				labels.emplace(std::string(name),
				               std::pair{static_cast<std::uint32_t>(result.words.size()), lineNumber});
			}
			line = trim(line.substr(colon + 1));
		}
		if (line.empty()) {
			continue;
		}

		std::vector<std::string_view> parts = words(line);
		std::string name = upper(parts[0]);
		std::size_t index = result.words.size();
		if (index == capacity) {
			error(lineNumber, std::format("the program does not fit in the ROM ({} words)", capacity));
		}
		if (name == ".BYTE") {
			if (parts.size() != 2) {
				error(lineNumber, parts.size() < 2 ? ".byte needs a number" : ".byte takes one number");
				continue;
			}
			result.words.push_back(operand(parts[1], lineNumber, WORD_BITS, index));
			result.lines.push_back(lineNumber);
			continue;
		}
		auto it = std::ranges::find(INSTRUCTIONS, name, &Instruction::name);
		if (it == INSTRUCTIONS.end()) {
			error(lineNumber, std::format("unknown instruction '{}'", parts[0]));
			continue;
		}
		auto opcode = static_cast<std::uint32_t>(it - INSTRUCTIONS.begin());
		std::uint32_t value = 0;
		if (it->operand == Operand::None) {
			if (parts.size() > 1) {
				error(lineNumber, std::format("{} takes no operand", it->name));
			}
		} else if (parts.size() < 2) {
			error(lineNumber, std::format("{} needs {}", it->name, operandName(it->operand)));
		} else if (parts.size() > 2) {
			error(lineNumber, std::format("{} takes one operand", it->name));
		} else {
			value = operand(parts[1], lineNumber, OPERAND_BITS, index);
		}
		result.words.push_back(opcode << OPERAND_BITS | value);
		result.lines.push_back(lineNumber);
	}

	for (const Pending& p : pending) {
		auto it = labels.find(p.label);
		if (it == labels.end()) {
			error(p.line, std::format("unknown label '{}'", p.label));
			continue;
		}
		std::uint32_t address = it->second.first;
		if (address > (1u << p.bits) - 1) {
			error(p.line,
			      std::format("the label '{}' ({}) does not fit in {} bits", p.label, address, p.bits));
			continue;
		}
		result.words[p.word] |= address;
	}
	std::ranges::stable_sort(result.errors, {}, &AssemblyError::line);
	if (!result.errors.empty()) {
		result.words.clear();
		result.lines.clear();
	}
	return result;
}

std::string disassemble(std::uint32_t word) {
	if (word > WORD_MASK) {
		return std::format(".byte 0x{:X}", word);
	}
	const Instruction& instruction = INSTRUCTIONS[word >> OPERAND_BITS];
	std::uint32_t value = word & OPERAND_MASK;
	if (instruction.operand == Operand::None) {
		return value == 0 ? std::string(instruction.name) : std::format(".byte 0x{:03X}", word);
	}
	return std::format("{} {}", instruction.name, value);
}

std::string listing(std::span<const std::uint32_t> words) {
	std::string text;
	for (size_t i = 0; i < words.size(); i++) {
		text += std::format("{:02X}: {:03X}  {}\n", i, words[i], disassemble(words[i]));
	}
	return text;
}

} // namespace logic
