// A signal on a wire or bus: 1 to 32 bits, each bit 0, 1 or X (unknown). A port of core/value.hpp.
// Bits are kept as unsigned 32-bit numbers (every result goes through `>>> 0`).

export const MAX_WIDTH = 32;

/** The bits 0..width-1 set */
export function widthMask(width: number): number {
  return width >= 32 ? 0xffffffff : ((1 << width) >>> 0) - 1;
}

export class Value {
  /** The value of the known bits (0 where a bit is unknown) */
  readonly bits: number;
  /** 1 where the bit is 0 or 1, 0 where it is X */
  readonly known: number;
  readonly width: number;

  private constructor(bits: number, known: number, width: number) {
    this.bits = bits >>> 0;
    this.known = known >>> 0;
    this.width = width;
  }

  /** All bits unknown */
  static x(width: number): Value {
    return new Value(0, 0, width);
  }

  /** A fully known value (bits above the width are dropped) */
  static of(bits: number, width: number): Value {
    const mask = widthMask(width);
    return new Value(bits & mask, mask, width);
  }

  /** Bits and known-mask (bits are cleared where unknown) */
  static make(bits: number, known: number, width: number): Value {
    const k = (known & widthMask(width)) >>> 0;
    return new Value(bits & k, k, width);
  }

  get mask(): number {
    return widthMask(this.width);
  }
  get fullyKnown(): boolean {
    return this.known === this.mask;
  }
  get isX(): boolean {
    return this.known === 0;
  }
  /** Bit 0 is a known 1 */
  get isOne(): boolean {
    return (this.known & 1) !== 0 && (this.bits & 1) !== 0;
  }
  /** Bit 0 is a known 0 */
  get isZero(): boolean {
    return (this.known & 1) !== 0 && (this.bits & 1) === 0;
  }
  /** The bits that are a known 1 */
  get ones(): number {
    return (this.bits & this.known) >>> 0;
  }
  /** The bits that are a known 0 */
  get zeros(): number {
    return (~this.bits & this.known & this.mask) >>> 0;
  }
  /** Bit i: 0, 1 or -1 for X */
  bit(i: number): number {
    return ((this.known >>> i) & 1) !== 0 ? (this.bits >>> i) & 1 : -1;
  }

  equals(other: Value): boolean {
    return this.bits === other.bits && this.known === other.known && this.width === other.width;
  }

  /** "0101", "1X0" (most significant bit first) */
  binary(): string {
    let text = '';
    for (let i = this.width - 1; i >= 0; i--) {
      const b = this.bit(i);
      text += b < 0 ? 'X' : String(b);
    }
    return text;
  }

  /** "0x2A", or "0x?" when not fully known */
  hex(): string {
    if (!this.fullyKnown) {
      return '0x?';
    }
    return '0x' + this.bits.toString(16).toUpperCase().padStart(Math.ceil(this.width / 4), '0');
  }

  /** Decimal, or "X" */
  decimal(): string {
    return this.fullyKnown ? String(this.bits) : 'X';
  }
}

// Bitwise logic with X: a known 0 decides AND, a known 1 decides OR, XOR needs both bits known.

export function logicAnd(a: Value, b: Value): Value {
  const one = a.ones & b.ones;
  const zero = a.zeros | b.zeros;
  return Value.make(one, one | zero, a.width);
}

export function logicOr(a: Value, b: Value): Value {
  const one = a.ones | b.ones;
  const zero = a.zeros & b.zeros;
  return Value.make(one, one | zero, a.width);
}

export function logicXor(a: Value, b: Value): Value {
  return Value.make(a.bits ^ b.bits, a.known & b.known, a.width);
}

export function logicNot(a: Value): Value {
  return Value.make(~a.bits, a.known, a.width);
}

/** Where two values agree keep the bit, elsewhere X */
export function merge(a: Value, b: Value): Value {
  const same = a.known & b.known & ~(a.bits ^ b.bits);
  return Value.make(a.bits, same, a.width);
}
