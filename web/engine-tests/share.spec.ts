// A circuit in a link comes out as it went in; a damaged link is told apart.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { hasCircuit, packCircuit, unpackCircuit } from '../src/app/editor/share';
import { loadDocument, saveDocument } from '../src/app/engine/json-io';

describe('a circuit in a link', () => {
  it('comes out as it went in', async () => {
    const text = readFileSync('../examples/cpu.json', 'utf8');
    const hash = await packCircuit(text);
    expect(hash).toMatch(/^#c=[A-Za-z0-9_-]+$/);
    expect(hasCircuit(hash)).toBe(true);
    expect(hash.length).toBeLessThan(8000);
    const back = loadDocument((await unpackCircuit(hash))!);
    const before = loadDocument(text);
    expect(back.ok && before.ok && saveDocument(back.document) === saveDocument(before.document)).toBe(true);
  });

  it('is told apart when the link was cut off or is something else', async () => {
    const hash = await packCircuit(readFileSync('../examples/basics.json', 'utf8'));
    expect(await unpackCircuit(hash.slice(0, hash.length / 2))).toBeNull();
    expect(await unpackCircuit('#c=%%%')).toBeNull();
    expect(hasCircuit('#lessons')).toBe(false);
  });

  it('does not unpack to more than a circuit can be', async () => {
    const bomb = await packCircuit(JSON.stringify('0'.repeat(6_000_000)));
    expect(await unpackCircuit(bomb)).toBeNull();
  });
});
