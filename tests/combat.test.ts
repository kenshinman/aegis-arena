import { describe, expect, it } from 'vitest';
import { PLAYER, VITALS, WEAPONS } from '../shared/constants';
import { ARENA } from '../shared/map';
import { aimDir, newMoveState, rayPlayers, rayWorld, stepPlayer } from '../shared/physics';
import { BTN } from '../shared/constants';
import { newWeaponState, stepWeapon } from '../shared/weapons';
import { applyDamage, fullVitals, pickSpawn, regenerate } from '../server/combat';

const [CARBINE, LANCER] = WEAPONS;

describe('damage rules', () => {
  it('carbine body shots drain shields before health', () => {
    const v = fullVitals();
    const r = applyDamage(v, CARBINE, false, 0);
    expect(v.shield).toBe(VITALS.shieldMax - 8);
    expect(v.health).toBe(VITALS.healthMax);
    expect(r.shieldDamage).toBe(8);
    expect(r.killed).toBe(false);
  });

  it('lancer is strong vs shields and spills leftover damage into health', () => {
    const v = fullVitals();
    const r = applyDamage(v, LANCER, false, 0);
    expect(v.shield).toBe(0);
    expect(r.shieldBroken).toBe(true);
    // 48*1.6 = 76.8 shield damage potential; 70 absorbed -> 6.8/1.6 = 4.25 raw left over
    expect(v.health).toBeCloseTo(100 - 4.25, 5);
  });

  it('headshots multiply damage', () => {
    const v = { shield: 0, health: 100, lastDamageAt: 0 };
    applyDamage(v, LANCER, true, 0);
    expect(v.health).toBe(100 - 96);
  });

  it('kills when health reaches zero and never goes negative', () => {
    const v = { shield: 0, health: 5, lastDamageAt: 0 };
    const r = applyDamage(v, LANCER, false, 0);
    expect(r.killed).toBe(true);
    expect(v.health).toBe(0);
    expect(r.healthDamage).toBe(5);
  });

  it('a full-vitals target dies to exactly 22 carbine body shots', () => {
    const v = fullVitals();
    let shots = 0;
    while (v.health > 0) { applyDamage(v, CARBINE, false, 0); shots++; }
    expect(shots).toBe(Math.ceil((VITALS.shieldMax + VITALS.healthMax) / CARBINE.damage));
  });

  it('lancer body shot + headshot kills a full-vitals target', () => {
    const v = fullVitals();
    applyDamage(v, LANCER, false, 0);
    const r = applyDamage(v, LANCER, true, 0);
    expect(r.killed).toBe(true);
  });
});

describe('regeneration', () => {
  it('waits for the shield delay, then recharges shields before health', () => {
    const v = { shield: 0, health: 50, lastDamageAt: 0 };
    regenerate(v, (VITALS.shieldDelay - 0.1) * 1000, 1);
    expect(v.shield).toBe(0);
    regenerate(v, VITALS.shieldDelay * 1000, 1);
    expect(v.shield).toBe(VITALS.shieldRate);
    expect(v.health).toBe(50);
    regenerate(v, VITALS.healthDelay * 1000, 1);
    expect(v.health).toBe(50 + VITALS.healthRate);
  });

  it('dead players do not regenerate', () => {
    const v = { shield: 0, health: 0, lastDamageAt: 0 };
    regenerate(v, 1e6, 10);
    expect(v.shield).toBe(0);
  });
});

describe('spawns', () => {
  it('picks a spawn among the farthest from enemies', () => {
    const enemy = { x: -30, y: 0, z: -32 };
    const s = pickSpawn(ARENA.spawns, [enemy], () => 0);
    const dists = ARENA.spawns.map((p) => Math.hypot(p.x - enemy.x, p.y - enemy.y, p.z - enemy.z)).sort((a, b) => b - a);
    expect(Math.hypot(s.x - enemy.x, s.y - enemy.y, s.z - enemy.z)).toBe(dists[0]);
  });
});

describe('weapons', () => {
  it('semi-auto lancer needs the trigger released between shots', () => {
    const w = newWeaponState();
    stepWeapon(w, 0, 1, 1 / 60); // switch
    for (let i = 0; i < 30; i++) stepWeapon(w, 0, 1, 1 / 60);
    let shots = 0;
    for (let i = 0; i < 200; i++) if (stepWeapon(w, BTN.FIRE, 1, 1 / 60)) shots++;
    expect(shots).toBe(1);
  });

  it('carbine fires ~10 rounds per second and auto-reloads when empty', () => {
    const w = newWeaponState();
    let shots = 0;
    for (let i = 0; i < 60; i++) if (stepWeapon(w, BTN.FIRE, 0, 1 / 60)) shots++;
    expect(shots).toBe(10);
    for (let i = 0; i < 600; i++) stepWeapon(w, BTN.FIRE, 0, 1 / 60);
    expect(w.ammo[0]).toBeGreaterThan(0); // reloaded at least once
  });
});

describe('movement & collision', () => {
  it('cannot walk through the core platform wall', () => {
    const s = newMoveState(0, 0, 12); // south of core, beside the ramp? x=0 is on the ramp -> use x=5
    s.x = 5;
    for (let i = 0; i < 180; i++) stepPlayer(ARENA, s, BTN.FWD, 0); // forward = -z, toward the core (z<=7)
    expect(s.z).toBeGreaterThanOrEqual(7 + PLAYER.radius - 0.01);
    expect(s.y).toBe(0);
  });

  it('walks up the ramp onto the core', () => {
    const s = newMoveState(0, 0, 19);
    for (let i = 0; i < 240; i++) stepPlayer(ARENA, s, BTN.FWD, 0);
    expect(s.y).toBe(4);
    expect(s.z).toBeLessThan(7);
  });

  it('jumps about 1.4 m and lands', () => {
    const s = newMoveState(20, 0, 30);
    let maxY = 0;
    stepPlayer(ARENA, s, BTN.JUMP, 0);
    for (let i = 0; i < 120; i++) { stepPlayer(ARENA, s, 0, 0); maxY = Math.max(maxY, s.y); }
    expect(maxY).toBeGreaterThan(1.3);
    expect(maxY).toBeLessThan(1.6);
    expect(s.y).toBe(0);
    expect(s.onGround).toBe(true);
  });

  it('walks underneath a bridge without bumping into it', () => {
    const s = newMoveState(-15, 0, 6);
    for (let i = 0; i < 120; i++) stepPlayer(ARENA, s, BTN.FWD, 0);
    expect(s.z).toBeLessThan(-2);
  });

  it('world rays stop at walls; player rays find head vs body', () => {
    const o = { x: 0, y: 1.6, z: 30 };
    expect(rayWorld(ARENA, o, { x: 0, y: 0, z: 1 }, 100)).toBeCloseTo(6, 3); // wall at z=36
    const d = aimDir(0, 0);
    const head = rayPlayers({ x: 0, y: PLAYER.headY, z: 30 }, d, [{ id: 7, x: 0, y: 0, z: 20 }], 100);
    expect(head?.id).toBe(7);
    expect(head?.head).toBe(true);
    const body = rayPlayers({ x: 0, y: 1, z: 30 }, d, [{ id: 7, x: 0, y: 0, z: 20 }], 100);
    expect(body?.head).toBe(false);
    const miss = rayPlayers({ x: 3, y: 1, z: 30 }, d, [{ id: 7, x: 0, y: 0, z: 20 }], 100);
    expect(miss).toBeNull();
  });
});
