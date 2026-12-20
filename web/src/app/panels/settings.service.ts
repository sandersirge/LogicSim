// What the user chose for the window (View menu), kept in the browser's storage.
import { Injectable, signal } from '@angular/core';

import { setLight } from '../canvas/painter';
import { clearIcons } from '../canvas/part-icon';

const SETTINGS_KEY = 'logicsim.settings'; // index.html reads it too, so that the page starts in its theme

interface Settings {
  minimap: boolean;
  light: boolean;
}

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly saved = read();
  /** The overview in the corner, while part of the circuit is out of view */
  readonly minimap = signal(this.saved.minimap !== false);
  /** The light theme */
  readonly light = signal(this.saved.light === true);

  constructor() {
    this.paint();
  }

  toggleMinimap(): void {
    this.minimap.update((on) => !on);
    this.save();
  }

  toggleLight(): void {
    this.light.update((on) => !on);
    this.paint();
    this.save();
  }

  /** Puts the theme on the page and on what the canvases draw */
  private paint(): void {
    const root = document.documentElement;
    if (this.light()) root.dataset['theme'] = 'light';
    else delete root.dataset['theme'];
    setLight(this.light());
    clearIcons();
    const panel = getComputedStyle(root).getPropertyValue('--panel').trim();
    if (panel) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', panel);
  }

  private save(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ minimap: this.minimap(), light: this.light() } satisfies Settings));
    } catch {
      // Storage full or blocked: the settings last for this visit
    }
  }
}

function read(): Partial<Settings> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return typeof kept === 'object' && kept !== null ? kept : {};
  } catch {
    return {};
  }
}
