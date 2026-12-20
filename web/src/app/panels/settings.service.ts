// What the user chose for the window (View menu), kept in the browser's storage.
import { Injectable, signal } from '@angular/core';

const SETTINGS_KEY = 'logicsim.settings';

interface Settings {
  minimap: boolean;
}

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly saved = read();
  /** The overview in the corner, while part of the circuit is out of view */
  readonly minimap = signal(this.saved.minimap !== false);

  toggleMinimap(): void {
    this.minimap.update((on) => !on);
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ minimap: this.minimap() } satisfies Settings));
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
