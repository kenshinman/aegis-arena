// Pure combat rules. Kept free of networking so they are easy to unit test.
import { VITALS, WeaponDef } from '../shared/constants';
import { Spawn } from '../shared/map';

export interface Vitals {
  shield: number;
  health: number;
  /** server time (ms) of the most recent damage taken */
  lastDamageAt: number;
}

export interface DamageResult {
  shieldDamage: number;
  healthDamage: number;
  shieldBroken: boolean;
  killed: boolean;
}

/**
 * Apply one bullet's damage. Shields absorb first (scaled by the weapon's shieldMult),
 * any leftover raw damage spills into health. Headshots multiply raw damage.
 */
export function applyDamage(v: Vitals, weapon: WeaponDef, headshot: boolean, now: number): DamageResult {
  let raw = weapon.damage * (headshot ? weapon.headMult : 1);
  let shieldDamage = 0;
  const hadShield = v.shield > 0;
  if (v.shield > 0) {
    const potential = raw * weapon.shieldMult;
    shieldDamage = Math.min(v.shield, potential);
    v.shield -= shieldDamage;
    raw -= shieldDamage / weapon.shieldMult;
    if (v.shield < 1e-6) v.shield = 0;
  }
  const healthDamage = Math.min(v.health, Math.max(0, raw));
  v.health -= healthDamage;
  if (v.health < 1e-6) v.health = 0;
  v.lastDamageAt = now;
  return { shieldDamage, healthDamage, shieldBroken: hadShield && v.shield === 0, killed: v.health === 0 };
}

/** Recharge shields, then health, after their respective delays. `dt` in seconds. */
export function regenerate(v: Vitals, now: number, dt: number): void {
  if (v.health <= 0) return;
  const since = (now - v.lastDamageAt) / 1000;
  if (since >= VITALS.shieldDelay && v.shield < VITALS.shieldMax) {
    v.shield = Math.min(VITALS.shieldMax, v.shield + VITALS.shieldRate * dt);
  }
  if (since >= VITALS.healthDelay && v.health < VITALS.healthMax) {
    v.health = Math.min(VITALS.healthMax, v.health + VITALS.healthRate * dt);
  }
}

export const fullVitals = (now = -1e9): Vitals => ({ shield: VITALS.shieldMax, health: VITALS.healthMax, lastDamageAt: now });

/** Pick a spawn far from living enemies, with a little randomness among the best few. */
export function pickSpawn(spawns: Spawn[], enemies: { x: number; y: number; z: number }[], rng: () => number): Spawn {
  const scored = spawns.map((s) => {
    let d = Infinity;
    for (const e of enemies) d = Math.min(d, Math.hypot(e.x - s.x, e.y - s.y, e.z - s.z));
    return { s, d };
  });
  scored.sort((a, b) => b.d - a.d);
  const pool = scored.slice(0, Math.min(3, scored.length));
  return pool[Math.floor(rng() * pool.length)].s;
}
