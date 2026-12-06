// The built-in arithmetic parts: adder, comparator and ALU, against plain C++ arithmetic, and how
// they pass unknown (X) inputs on.
#include "bench.hpp"

using namespace test;

namespace {

Props sized(Kind kind, int width) {
	Props p = defaultProps(kind);
	p.width = width;
	return p;
}

void testAdder() {
	Bench b;
	int add = b.add(Kind::Adder, sized(Kind::Adder, 4));
	int a = b.input(4), y = b.input(4), cin = b.input(), s = b.output(4), cout = b.output();
	b.wire(a, "out", add, "A");
	b.wire(y, "out", add, "B");
	b.wire(cin, "out", add, "Cin");
	b.wire(add, "S", s, "in");
	b.wire(add, "Cout", cout, "in");
	b.build();
	bool ok = true;
	for (std::uint32_t x = 0; x < 16; x++) {
		for (std::uint32_t z = 0; z < 16; z++) {
			for (std::uint32_t c = 0; c < 2; c++) {
				b.set(a, x);
				b.set(y, z);
				b.set(cin, c);
				b.settle();
				std::uint32_t sum = x + z + c;
				ok = ok && b.get(s) == (sum & 15) && b.get(cout) == sum >> 4;
			}
		}
	}
	check(ok, "4-bit adder: every A + B + Cin");

	// An open Cin counts as 0; 32 bits do not overflow the arithmetic
	Bench w;
	int add32 = w.add(Kind::Adder, sized(Kind::Adder, 32));
	int p = w.input(32), q = w.input(32), r = w.output(32), co = w.output();
	w.wire(p, "out", add32, "A");
	w.wire(q, "out", add32, "B");
	w.wire(add32, "S", r, "in");
	w.wire(add32, "Cout", co, "in");
	w.build();
	w.set(p, 0xFFFFFFFFu);
	w.set(q, 2);
	w.settle();
	check(w.get(r) == 1 && w.get(co) == 1, "32-bit: 0xFFFFFFFF + 2 = 1 carry 1");

	// An unknown input makes the sum unknown
	Bench x;
	int addx = x.add(Kind::Adder, sized(Kind::Adder, 4));
	int only = x.input(4), sx = x.output(4);
	x.wire(only, "out", addx, "A");
	x.wire(addx, "S", sx, "in");
	x.build();
	x.set(only, 3);
	x.settle();
	check(x.read(sx).isX(), "A + X is X");
}

void testComparator() {
	Bench b;
	int cmp = b.add(Kind::Comparator, sized(Kind::Comparator, 4));
	int a = b.input(4), y = b.input(4), lt = b.output(), eq = b.output(), gt = b.output();
	b.wire(a, "out", cmp, "A");
	b.wire(y, "out", cmp, "B");
	b.wire(cmp, "LT", lt, "in");
	b.wire(cmp, "EQ", eq, "in");
	b.wire(cmp, "GT", gt, "in");
	b.build();
	bool ok = true;
	for (std::uint32_t x = 0; x < 16; x++) {
		for (std::uint32_t z = 0; z < 16; z++) {
			b.set(a, x);
			b.set(y, z);
			b.settle();
			ok = ok && b.get(lt) == (x < z) && b.get(eq) == (x == z) && b.get(gt) == (x > z);
		}
	}
	check(ok, "comparator: every pair of 4-bit numbers");
}

std::uint32_t aluExpected(std::uint32_t op, std::uint32_t a, std::uint32_t b, std::uint32_t& carry) {
	carry = 0;
	switch (op) {
	case 0:
		carry = (a + b) >> 4 & 1;
		return (a + b) & 15;
	case 1:
		carry = a < b;
		return (a - b) & 15;
	case 2:
		return a & b;
	case 3:
		return a | b;
	case 4:
		return a ^ b;
	case 5:
		return ~a & 15;
	case 6:
		carry = a >> 3 & 1;
		return (a << 1) & 15;
	default:
		return b;
	}
}

void testAlu() {
	Bench b;
	int alu = b.add(Kind::Alu, sized(Kind::Alu, 4));
	int a = b.input(4), y = b.input(4), op = b.input(3);
	int out = b.output(4), c = b.output(), z = b.output(), n = b.output();
	b.wire(a, "out", alu, "A");
	b.wire(y, "out", alu, "B");
	b.wire(op, "out", alu, "OP");
	b.wire(alu, "Y", out, "in");
	b.wire(alu, "C", c, "in");
	b.wire(alu, "Z", z, "in");
	b.wire(alu, "N", n, "in");
	b.build();
	for (std::uint32_t o = 0; o < 8; o++) {
		bool ok = true;
		for (std::uint32_t x = 0; x < 16; x++) {
			for (std::uint32_t w = 0; w < 16; w++) {
				b.set(a, x);
				b.set(y, w);
				b.set(op, o);
				b.settle();
				std::uint32_t carry = 0;
				std::uint32_t want = aluExpected(o, x, w, carry);
				ok = ok && b.get(out) == want && b.get(c) == carry && b.get(z) == (want == 0) &&
				     b.get(n) == (want >> 3);
			}
		}
		check(ok, std::format("ALU operation {} on every pair of 4-bit numbers", o));
	}

	// Unknowns: an unknown operation gives X; AND with a known 0 still gives 0 there
	Bench u;
	int alu2 = u.add(Kind::Alu, sized(Kind::Alu, 4));
	int a2 = u.input(4), op2 = u.input(3), y2 = u.output(4), z2 = u.output();
	u.wire(a2, "out", alu2, "A");
	u.wire(op2, "out", alu2, "OP");
	u.wire(alu2, "Y", y2, "in");
	u.wire(alu2, "Z", z2, "in");
	u.build();
	u.set(a2, 0);
	u.set(op2, 2);
	u.settle();
	check(u.get(y2) == 0 && u.get(z2) == 1, "0 AND X = 0, so Z is 1");
	u.set(op2, 0);
	u.settle();
	check(u.read(y2).isX() && u.read(z2).isX(), "0 + X is X");
	u.set(a2, 5);
	u.set(op2, 6);
	u.settle();
	check(u.get(y2) == 10 && u.get(z2) == 0, "shifting needs only A");
}

} // namespace

int main() {
	testAdder();
	testComparator();
	testAlu();
	return report("arith_test");
}
