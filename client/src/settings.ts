export interface Settings {
  sensitivity: number;
  fov: number;
  volume: number;
  invertY: boolean;
  seenControls: boolean;
  name: string;
}

const KEY = 'aegis-settings-v1';
const DEFAULTS: Settings = { sensitivity: 1, fov: 85, volume: 0.7, invertY: false, seenControls: false, name: '' };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
