#include "core/value.hpp"

#include <format>

namespace logic {

std::string Value::binary() const {
	std::string text;
	for (int i = width - 1; i >= 0; i--) {
		int b = bit(i);
		text += (undriven >> i & 1) ? 'Z' : b < 0 ? 'X' : static_cast<char>('0' + b);
	}
	return text;
}

std::string Value::hex() const {
	if (isZ()) {
		return "Z";
	}
	if (!fullyKnown()) {
		return "0x?";
	}
	return std::format("0x{:0{}X}", bits, (width + 3) / 4);
}

std::string Value::decimal() const {
	return fullyKnown() ? std::to_string(bits) : isZ() ? "Z" : "X";
}

Value logicAnd(Value a, Value b) {
	std::uint32_t one = a.ones() & b.ones();
	std::uint32_t zero = a.zeros() | b.zeros();
	return Value::make(one, one | zero, a.width);
}

Value logicOr(Value a, Value b) {
	std::uint32_t one = a.ones() | b.ones();
	std::uint32_t zero = a.zeros() & b.zeros();
	return Value::make(one, one | zero, a.width);
}

Value logicXor(Value a, Value b) {
	return Value::make(a.bits ^ b.bits, a.known & b.known, a.width);
}

Value logicNot(Value a) {
	return Value::make(~a.bits, a.known, a.width);
}

Value merge(Value a, Value b) {
	std::uint32_t same = a.known & b.known & ~(a.bits ^ b.bits);
	return Value::make(a.bits, same, a.width);
}

Value resolve(std::span<const Value> drivers, int pull, int width, std::uint32_t* conflict) {
	std::uint32_t mask = widthMask(width);
	std::uint32_t driven = 0, ones = 0, zeros = 0, unknown = 0;
	for (const Value& d : drivers) {
		std::uint32_t here = ~d.undriven & mask;
		driven |= here;
		ones |= d.ones() & here;
		zeros |= d.zeros() & here;
		unknown |= ~d.known & here;
	}
	std::uint32_t clash = ones & zeros;
	if (conflict != nullptr) {
		*conflict = clash;
	}
	std::uint32_t known = (ones | zeros) & ~clash & ~unknown;
	std::uint32_t bits = ones & known;
	std::uint32_t free = ~driven & mask;
	if (pull > 0) {
		bits |= free;
		known |= free;
		free = 0;
	} else if (pull < 0) {
		known |= free;
		free = 0;
	}
	return Value{bits, known, width, free};
}

} // namespace logic
