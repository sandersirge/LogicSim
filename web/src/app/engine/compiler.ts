// Turns a circuit (with its chips) into a flat netlist. A port of core/compiler.hpp: chip
// instances are expanded, wires and tunnels become nets (union-find over pin nodes), and problems
// are reported with the id of the top-level component they belong to.

import { Circuit, Library, PinRef, chipPorts, specOf } from './circuit';
import { Component } from './circuit';
import { Kind, defaultProps } from './components';
import { Netlist, Prim, newPrim } from './netlist';

const MAX_DEPTH = 32;

export interface Diagnostic {
  component: number; // top-level component id, -1 if none
  message: string;
  error: boolean;
}

export class Compiled {
  netlist = new Netlist();
  diagnostics: Diagnostic[] = [];
  /** For each top-level component id: the net of each of its pins */
  pinNets = new Map<number, number[]>();
  /** Top-level component id -> its primitive (sources, flip-flops, memories...) */
  prims = new Map<number, number>();

  hasErrors(): boolean {
    return this.diagnostics.some((d) => d.error);
  }
  net(component: number, pin: number): number {
    const nets = this.pinNets.get(component);
    if (!nets || pin < 0 || pin >= nets.length) return -1;
    return nets[pin];
  }
  prim(component: number): number {
    return this.prims.get(component) ?? -1;
  }
}

interface Node {
  width: number;
  owner: number;
  floating?: number;
}

interface PendingPrim {
  prim: Prim;
  inNodes: number[];
  outNodes: number[];
}

function isSink(kind: Kind): boolean {
  return kind === 'led' || kind === 'seven_segment' || kind === 'hex_display' || kind === 'probe' || kind === 'text';
}

class Builder {
  private nodes: Node[] = [];
  private parent: number[] = [];
  private nodeNet: number[] = [];
  private pending: PendingPrim[] = [];
  private topPrims: [number, number][] = [];
  private stack: string[] = [];
  private path: number[] = [];
  private driven = new Set<number>();

  constructor(private readonly library: Library, private readonly result: Compiled) {}

  build(top: Circuit): void {
    const nodes = this.instantiate(top, null, -1);
    this.resolve();
    top.components.forEach((c, i) => {
      this.result.pinNets.set(c.id, nodes[i].map((node) => this.nodeNet[node]));
    });
  }

  private newNode(width: number, owner: number, floating?: number): number {
    this.nodes.push({ width, owner, floating });
    this.parent.push(this.parent.length);
    return this.nodes.length - 1;
  }

  private find(node: number): number {
    while (this.parent[node] !== node) {
      this.parent[node] = this.parent[this.parent[node]];
      node = this.parent[node];
    }
    return node;
  }

  private join(a: number, b: number): void {
    a = this.find(a);
    b = this.find(b);
    if (a !== b) this.parent[b] = a;
  }

  private error(owner: number, message: string): void {
    if (this.result.diagnostics.some((d) => d.component === owner && d.message === message)) return;
    this.result.diagnostics.push({ component: owner, message, error: true });
  }

  private instantiate(circuit: Circuit, ports: number[] | null, owner: number): number[][] {
    const pinNodes: number[][] = circuit.components.map(() => []);
    const tunnels = new Map<string, number>();
    const chipPortList = chipPorts(circuit);
    const top = ports === null;

    circuit.components.forEach((c, index) => {
      const who = top ? c.id : owner;
      const spec = specOf(c, this.library);
      for (const pin of spec.pins) {
        pinNodes[index].push(this.newNode(pin.width, who, pin.output ? undefined : pin.floating));
      }
      const nodes = pinNodes[index];
      switch (c.kind) {
        case 'text':
          break;
        case 'tunnel': {
          const existing = tunnels.get(c.props.text);
          if (existing === undefined) tunnels.set(c.props.text, nodes[0]);
          else this.join(existing, nodes[0]);
          break;
        }
        case 'input_pin':
          if (top) this.addPrim(c, who, [], nodes);
          else this.join(nodes[0], ports![chipPortList.inputs.indexOf(index)]);
          break;
        case 'output_pin':
          if (!top) this.join(nodes[0], ports![chipPortList.inputs.length + chipPortList.outputs.indexOf(index)]);
          break;
        case 'chip':
          this.instantiateChip(c, nodes, who);
          break;
        default: {
          if (isSink(c.kind)) break;
          const ins: number[] = [];
          const outs: number[] = [];
          spec.pins.forEach((pin, p) => (pin.output ? outs : ins).push(nodes[p]));
          this.addPrim(c, who, ins, outs);
          break;
        }
      }
    });

    for (const w of circuit.wires) {
      const a = this.nodeOf(circuit, pinNodes, w.from);
      const b = this.nodeOf(circuit, pinNodes, w.to);
      if (a < 0 || b < 0) {
        this.error(
          top ? (a < 0 ? w.from.component : w.to.component) : owner,
          top ? 'A wire ends at a pin that does not exist' : 'A chip contains a broken wire',
        );
        continue;
      }
      this.join(a, b);
    }
    return pinNodes;
  }

  private nodeOf(circuit: Circuit, pinNodes: number[][], ref: PinRef): number {
    const index = circuit.components.findIndex((c) => c.id === ref.component);
    if (index < 0) return -1;
    const nodes = pinNodes[index];
    return ref.pin >= 0 && ref.pin < nodes.length ? nodes[ref.pin] : -1;
  }

  private instantiateChip(c: Component, nodes: number[], who: number): void {
    const def = this.library.find(c.props.chip);
    if (!def) {
      this.error(who, `Unknown chip "${c.props.chip}"`);
      return;
    }
    if (this.stack.includes(c.props.chip) || this.stack.length >= MAX_DEPTH) {
      this.error(who, `Chip "${c.props.chip}" contains itself`);
      return;
    }
    this.stack.push(c.props.chip);
    this.path.push(c.id);
    this.instantiate(def.circuit, nodes, who);
    this.path.pop();
    this.stack.pop();
  }

  private addPrim(c: Component, who: number, ins: number[], outs: number[]): void {
    const prim = newPrim(c.kind, c.props);
    prim.delay = c.props.delay;
    prim.owner = who;
    prim.path = [...this.path, c.id];
    this.pending.push({ prim, inNodes: ins, outNodes: outs });
    if (this.stack.length === 0) this.topPrims.push([c.id, this.pending.length - 1]);
  }

  private resolve(): void {
    const netlist = this.result.netlist;
    const n = this.nodes.length;
    const classNet = new Array<number>(n).fill(-1);
    this.nodeNet = new Array<number>(n).fill(-1);
    for (let i = 0; i < n; i++) {
      const root = this.find(i);
      if (classNet[root] < 0) classNet[root] = netlist.addNet(this.nodes[root].width);
      const net = classNet[root];
      if (netlist.nets[net].width === this.nodes[i].width) {
        this.nodeNet[i] = net;
      } else {
        this.error(this.nodes[i].owner, `Width mismatch: a ${this.nodes[i].width}-bit pin is wired to a ${netlist.nets[net].width}-bit wire`);
        this.nodeNet[i] = netlist.addNet(this.nodes[i].width);
      }
    }

    const primIndex: number[] = [];
    for (const pp of this.pending) {
      pp.prim.in = pp.inNodes.map((node) => this.nodeNet[node]);
      pp.prim.out = pp.outNodes.map((node) => {
        let net = this.nodeNet[node];
        if (netlist.nets[net].driver >= 0 || this.driven.has(net)) {
          this.error(pp.prim.owner, 'Two outputs are connected to each other');
          net = netlist.addNet(this.nodes[node].width);
        }
        this.driven.add(net);
        return net;
      });
      primIndex.push(netlist.addPrim(pp.prim));
    }
    for (const [id, pending] of this.topPrims) this.result.prims.set(id, primIndex[pending]);

    // Undriven nets read by an optional pin (enable, reset...) get that pin's default value
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i];
      const net = this.nodeNet[i];
      if (node.floating === undefined || netlist.nets[net].driver >= 0) continue;
      const props = defaultProps('constant');
      props.width = node.width;
      props.value = node.floating;
      const constant = newPrim('constant', props);
      constant.delay = 0;
      constant.owner = node.owner;
      constant.out = [net];
      netlist.addPrim(constant);
    }
  }
}

export function compile(circuit: Circuit, library: Library): Compiled {
  const result = new Compiled();
  new Builder(library, result).build(circuit);
  return result;
}
