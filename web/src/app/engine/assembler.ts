/**
 * An assembler (and disassembler) for the tiny computer of examples/cpu.json: it turns a program
 * as text into the words of its program ROM. A port of core/assembler.cpp; both run the cases in
 * tests/assembler_cases.json.
 *
 * A word is 12 bits: the opcode in bits 8-11, the operand (a number n or an address a) in bits 0-7.
 * Syntax, one instruction per line:
 *   loop:  ADD 1      ; a label, an instruction with its operand, a comment
 *          JZ  done   ; jumps name a label (or an address)
 *          .byte 0x123 ; a raw word
 * Instruction names are not case sensitive, labels are. Numbers are decimal, 0x hex or 0b binary.
 * A label stands for the address of the next word; it can be used before or after it is defined.
 */

export type Operand = 'none' | 'number' | 'address';

export interface Instruction {
  name: string;
  operand: Operand;
  what: string; // "A = A + RAM[a]"
}

export const WORD_BITS = 12;
export const OPERAND_BITS = 8;

/** The 16 instructions, in opcode order (also in tools/examples/cpu_isa.json) */
export const INSTRUCTIONS: readonly Instruction[] = [
  { name: 'NOP', operand: 'none', what: 'do nothing' },
  { name: 'LDI', operand: 'number', what: 'A = n' },
  { name: 'LDA', operand: 'address', what: 'A = RAM[a]' },
  { name: 'STA', operand: 'address', what: 'RAM[a] = A' },
  { name: 'ADD', operand: 'address', what: 'A = A + RAM[a]' },
  { name: 'SUB', operand: 'address', what: 'A = A - RAM[a]' },
  { name: 'AND', operand: 'address', what: 'A = A and RAM[a]' },
  { name: 'OR', operand: 'address', what: 'A = A or RAM[a]' },
  { name: 'XOR', operand: 'address', what: 'A = A xor RAM[a]' },
  { name: 'ADDI', operand: 'number', what: 'A = A + n' },
  { name: 'SUBI', operand: 'number', what: 'A = A - n' },
  { name: 'JMP', operand: 'address', what: 'go to a' },
  { name: 'JZ', operand: 'address', what: 'go to a if the last result was 0' },
  { name: 'JC', operand: 'address', what: 'go to a if the last result carried (or borrowed)' },
  { name: 'OUT', operand: 'none', what: 'show A on the display' },
  { name: 'HLT', operand: 'none', what: 'stop' },
];

export interface AssemblyError {
  line: number; // 1-based; 0 = the program as a whole
  message: string;
}

/** "line 4: JZ needs an address" */
export function errorText(e: AssemblyError): string {
  return e.line > 0 ? `line ${e.line}: ${e.message}` : e.message;
}

export interface Assembly {
  words: number[]; // empty when there are errors
  lines: number[]; // the source line of each word
  errors: AssemblyError[];
}

const MAX_ERRORS = 20;
const LABEL = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** "12", "0x1F", "0b101" (null when it is not a number, or too big for 32 bits) */
function parseNumber(s: string): number | null {
  let digits = s;
  let pattern = /^[0-9]+$/;
  let base = 10;
  if (/^0[xX]/.test(s) && s.length > 2) {
    digits = s.slice(2);
    pattern = /^[0-9a-fA-F]+$/;
    base = 16;
  } else if (/^0[bB]/.test(s) && s.length > 2) {
    digits = s.slice(2);
    pattern = /^[01]+$/;
    base = 2;
  }
  if (!pattern.test(digits)) return null;
  const value = parseInt(digits, base);
  return value > 0xffff_ffff ? null : value;
}

/** Assembles a program for a ROM of `capacity` words */
export function assemble(source: string, capacity = 256): Assembly {
  const words: number[] = [];
  const lines: number[] = [];
  const errors: AssemblyError[] = [];
  const labels = new Map<string, { address: number; line: number }>();
  const pending: { word: number; line: number; label: string; bits: number }[] = [];
  const error = (line: number, message: string) => {
    if (errors.length < MAX_ERRORS) errors.push({ line, message });
  };
  // The value of an operand: a number, or a label (resolved at the end if not known yet)
  const operand = (text: string, line: number, bits: number, word: number): number => {
    const limit = 2 ** bits - 1;
    const n = parseNumber(text);
    if (n !== null) {
      if (n > limit) error(line, `${text} does not fit in ${bits} bits`);
      return (n & limit) >>> 0;
    }
    if (!LABEL.test(text)) {
      error(line, `'${text}' is not a number or a label`);
      return 0;
    }
    pending.push({ word, line, label: text, bits });
    return 0;
  };

  source.split('\n').forEach((raw, i) => {
    const lineNumber = i + 1;
    let line = raw;
    const comment = line.indexOf(';');
    if (comment >= 0) line = line.slice(0, comment);
    line = line.trim();

    // Labels: "loop:" (several may stand before one instruction)
    let colon: number;
    while ((colon = line.indexOf(':')) >= 0) {
      const name = line.slice(0, colon).trim();
      const known = labels.get(name);
      if (!LABEL.test(name)) {
        error(lineNumber, `'${name}' cannot be a label (use letters, digits and _, not starting with a digit)`);
      } else if (known) {
        error(lineNumber, `the label '${name}' is already on line ${known.line}`);
      } else {
        labels.set(name, { address: words.length, line: lineNumber });
      }
      line = line.slice(colon + 1).trim();
    }
    if (line === '') return;

    const parts = line.split(/\s+/);
    const name = parts[0].toUpperCase();
    const index = words.length;
    if (index === capacity) error(lineNumber, `the program does not fit in the ROM (${capacity} words)`);
    if (name === '.BYTE') {
      if (parts.length !== 2) {
        error(lineNumber, parts.length < 2 ? '.byte needs a number' : '.byte takes one number');
        return;
      }
      words.push(operand(parts[1], lineNumber, WORD_BITS, index));
      lines.push(lineNumber);
      return;
    }
    const opcode = INSTRUCTIONS.findIndex((ins) => ins.name === name);
    if (opcode < 0) {
      error(lineNumber, `unknown instruction '${parts[0]}'`);
      return;
    }
    const ins = INSTRUCTIONS[opcode];
    let value = 0;
    if (ins.operand === 'none') {
      if (parts.length > 1) error(lineNumber, `${ins.name} takes no operand`);
    } else if (parts.length < 2) {
      error(lineNumber, `${ins.name} needs ${ins.operand === 'number' ? 'a number' : 'an address'}`);
    } else if (parts.length > 2) {
      error(lineNumber, `${ins.name} takes one operand`);
    } else {
      value = operand(parts[1], lineNumber, OPERAND_BITS, index);
    }
    words.push(((opcode << OPERAND_BITS) | value) >>> 0);
    lines.push(lineNumber);
  });

  for (const p of pending) {
    const label = labels.get(p.label);
    if (!label) {
      error(p.line, `unknown label '${p.label}'`);
      continue;
    }
    if (label.address > 2 ** p.bits - 1) {
      error(p.line, `the label '${p.label}' (${label.address}) does not fit in ${p.bits} bits`);
      continue;
    }
    words[p.word] = (words[p.word] | label.address) >>> 0;
  }
  errors.sort((a, b) => a.line - b.line); // stable
  return errors.length > 0 ? { words: [], lines: [], errors } : { words, lines, errors };
}

const hex = (n: number, digits = 0) => n.toString(16).toUpperCase().padStart(digits, '0');

/** One word as an instruction: "ADD 1", "OUT", or ".byte 0x123" for a word that is not one */
export function disassemble(word: number): string {
  if (word > 2 ** WORD_BITS - 1) return `.byte 0x${hex(word)}`;
  const ins = INSTRUCTIONS[word >>> OPERAND_BITS];
  const value = word & (2 ** OPERAND_BITS - 1);
  if (ins.operand === 'none') return value === 0 ? ins.name : `.byte 0x${hex(word, 3)}`;
  return `${ins.name} ${value}`;
}

/** The ROM's contents as a listing, one word per line: "05: 401  ADD 1" */
export function listing(words: readonly number[]): string {
  return words.map((w, i) => `${hex(i, 2)}: ${hex(w, 3)}  ${disassemble(w)}\n`).join('');
}
