// A circuit in a link: its file, packed, after the # of the address. Browsers do not send that part
// to the server, so the circuit goes only to whoever gets the link.

const PREFIX = '#c=';
/** More than any circuit: a link that unpacks to more than this is not opened */
const MOST_BYTES = 5_000_000;

/** The part of a link from # on, for a circuit file's text */
export async function packCircuit(text: string): Promise<string> {
  const small = new TextEncoder().encode(JSON.stringify(JSON.parse(text))); // without the indentation
  const packed = await read(new Blob([small]).stream().pipeThrough(new CompressionStream('deflate-raw')), Infinity);
  let binary = '';
  for (const byte of packed) binary += String.fromCharCode(byte);
  return PREFIX + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function hasCircuit(hash: string): boolean {
  return hash.startsWith(PREFIX);
}

/** The circuit file in the part of a link from # on; null when it is damaged (cut short, say) */
export async function unpackCircuit(hash: string): Promise<string | null> {
  try {
    const binary = atob(hash.slice(PREFIX.length).replaceAll('-', '+').replaceAll('_', '/'));
    const packed = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const bytes = await read(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')), MOST_BYTES);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function read(stream: ReadableStream<Uint8Array>, most: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > most) {
      await reader.cancel();
      throw new Error('too large');
    }
    chunks.push(part.value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}
