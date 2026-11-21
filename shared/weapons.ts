// Weapon state machine shared by client prediction and the server.
import { BTN, WEAPONS, WEAPON_SWITCH_TIME } from './constants';

export interface WeaponState {
  slot: number;
  ammo: number[];
  cooldown: number;
  reload: number; // seconds remaining, 0 = not reloading
  switchT: number;
  prevFire: boolean;
}

export const newWeaponState = (): WeaponState => ({
  slot: 0, ammo: WEAPONS.map((w) => w.mag), cooldown: 0, reload: 0, switchT: 0, prevFire: false,
});
export const cloneWeapon = (w: WeaponState): WeaponState => ({ ...w, ammo: [...w.ammo] });

/** Advance one input step. Returns true if a shot was fired this step. */
export function stepWeapon(ws: WeaponState, buttons: number, slot: number, dt: number): boolean {
  if (slot !== ws.slot && slot >= 0 && slot < WEAPONS.length) {
    ws.slot = slot;
    ws.switchT = WEAPON_SWITCH_TIME;
    ws.reload = 0;
  }
  const def = WEAPONS[ws.slot];
  ws.cooldown = Math.max(0, ws.cooldown - dt);
  ws.switchT = Math.max(0, ws.switchT - dt);
  if (ws.reload > 0) {
    ws.reload -= dt;
    if (ws.reload <= 1e-6) { ws.reload = 0; ws.ammo[ws.slot] = def.mag; }
  }
  const fire = (buttons & BTN.FIRE) !== 0;
  const ready = ws.switchT <= 0 && ws.reload === 0;
  if (buttons & BTN.RELOAD && ready && ws.ammo[ws.slot] < def.mag) ws.reload = def.reload;

  let fired = false;
  if (fire && ready && ws.reload === 0 && ws.cooldown <= 1e-6 && (def.auto || !ws.prevFire)) {
    if (ws.ammo[ws.slot] > 0) {
      ws.ammo[ws.slot]--;
      ws.cooldown = def.interval;
      fired = true;
      if (ws.ammo[ws.slot] === 0) ws.reload = def.reload;
    } else {
      ws.reload = def.reload;
    }
  }
  ws.prevFire = fire;
  return fired;
}
