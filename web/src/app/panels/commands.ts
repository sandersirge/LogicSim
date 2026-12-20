// Everything the command list (Ctrl+K) offers, and the search in it. The same rules as in the
// desktop app (core/commands.hpp).
import type { Menu, MenuItem } from './menu-bar';

export interface Command {
  title: string;
  /** Where it is: the menu it is in, "Place", "Go to"... */
  group: string;
  shortcut?: string;
  run: () => void;
}

/** How well a command matches: every word of the query must be in its title or group; 0: it does not */
export function matchScore(title: string, group: string, query: string): number {
  const name = title.toLowerCase();
  const all = `${group.toLowerCase()} ${name}`;
  const words = query.toLowerCase().split(' ').filter((w) => w !== '');
  let score = 1;
  for (const word of words) {
    if (!all.includes(word)) return 0;
    if (name.startsWith(word)) score += 4;
    else if (name.includes(` ${word}`)) score += 3;
    else if (name.includes(word)) score += 2;
  }
  return score;
}

/** The commands that match, the best first (else in their own order) */
export function findCommands(commands: Command[], query: string): Command[] {
  return commands
    .map((command, order) => ({ command, order, score: matchScore(command.title, command.group, query) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((m) => m.command);
}

/** What the menus can do now, as commands */
export function menuCommands(menus: Menu[]): Command[] {
  const commands: Command[] = [];
  const add = (items: MenuItem[], group: string) => {
    for (const item of items) {
      if (item.separator || item.note || item.enabled === false) continue;
      if (item.items) add(item.items, `${group} › ${item.label}`);
      else if (item.action) commands.push({ title: item.label.replace(/\.\.\.$/, ''), group, shortcut: item.shortcut, run: item.action });
    }
  };
  for (const menu of menus) add(menu.items, menu.label);
  return commands;
}
