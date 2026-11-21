import * as THREE from 'three';
import { BTN, INTERP_DELAY_MS, PLAYER, SIM_DT, VITALS, WEAPONS } from '../../shared/constants';
import { ARENA } from '../../shared/map';
import { aimDir, cloneMove, HitTarget, isSprinting, MoveState, newMoveState, rayPlayers, rayWorld, stepPlayer } from '../../shared/physics';
import { GameEvent, InputTuple, MatchInfo, PF, RosterEntry, ServerMsg, SelfSnap } from '../../shared/protocol';
import { newWeaponState, stepWeapon, WeaponState } from '../../shared/weapons';
import { Sfx } from './audio';
import { Avatar } from './avatar';
import { Effects } from './effects';
import { esc, Hud } from './hud';
import { Input } from './input';
import { Net, WelcomeMsg } from './net';
import { Settings } from './settings';
import { ViewModel } from './viewmodel';
import { World } from './world';

interface Pending { seq: number; b: number; yaw: number; slot: number }
interface Frame { t: number; x: number; y: number; z: number; yaw: number; pitch: number; flags: number; slot: number }

class Remote {
  frames: Frame[] = [];
  pos = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  flags = 0;
  shield: number = VITALS.shieldMax;
  spawnFx = false;
  constructor(public id: number, public avatar: Avatar) {}
}

const v3 = (a: [number, number, number]) => new THREE.Vector3(a[0], a[1], a[2]);
const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export class Game {
  myId = -1;
  code = '';
  priv = false;
  token = '';
  roster = new Map<number, RosterEntry>();
  match: MatchInfo | null = null;
  active = false;

  private move: MoveState = newMoveState();
  private weapon: WeaponState = newWeaponState();
  yaw = 0;
  pitch = 0;
  private slot = 0;
  private seq = 0;
  private pending: Pending[] = [];
  private acc = 0;
  private alive = false;
  private shield: number = VITALS.shieldMax;
  private health: number = VITALS.healthMax;
  private recharging = false;
  private respawnIn = 0;
  private deathPos = new THREE.Vector3();
  private killerId = -1;
  private remotes = new Map<number, Remote>();
  private smooth = new THREE.Vector3();
  private recoil = 0;
  private footDist = 0;
  private time = 0;
  private hudTimer = 0;
  private streak = 0;
  private lastKillAt = -10;
  private multi = 0;
  private viewmodel: ViewModel;
  private effects: Effects;
  private tmp = new THREE.Vector3();
  private look: [number, number] = [0, 0];

  constructor(
    private world: World, private hud: Hud, private sfx: Sfx, private net: Net,
    private input: Input, private settings: Settings,
  ) {
    this.viewmodel = new ViewModel(world.vmScene, '#3fa7ff');
    this.viewmodel.root.visible = false;
    this.effects = new Effects(world.scene);
  }

  // ------------------------------------------------------------------ session
  start(w: WelcomeMsg) {
    const resumed = this.active && w.id === this.myId;
    this.myId = w.id; this.token = w.token; this.code = w.code; this.priv = w.priv;
    this.match = w.match;
    this.setRoster(w.roster, true);
    if (!resumed) {
      this.alive = false;
      this.pending = [];
      this.seq = 0;
      this.streak = 0;
    }
    this.pending = [];
    this.active = true;
    this.hud.setRoom(w.code, w.priv);
    const me = this.roster.get(this.myId);
    if (me) this.viewmodel.setColor(me.color);
    this.hud.results(null, this.myId, 0);
  }

  stop() {
    this.active = false;
    for (const r of this.remotes.values()) { this.world.scene.remove(r.avatar.root); r.avatar.dispose(); }
    this.remotes.clear();
    this.roster.clear();
    this.viewmodel.root.visible = false;
    this.hud.death(false);
    this.hud.scoreboard(false, [], -1);
    this.hud.results(null, -1, 0);
    this.myId = -1;
    this.token = '';
  }

  onMessage(m: ServerMsg) {
    if (!this.active) return;
    switch (m.t) {
      case 'snap': this.onSnap(m); break;
      case 'ev': for (const e of m.e) this.onEvent(e); break;
      case 'roster': this.setRoster(m.r, false); break;
      case 'match':
        this.match = m.m;
        if (m.m.state === 'playing') { this.hud.toast('New match — fight!'); this.streak = 0; }
        break;
    }
  }

  private setRoster(list: RosterEntry[], silent: boolean) {
    const prev = this.roster;
    this.roster = new Map(list.map((r) => [r.id, r]));
    if (!silent) {
      for (const r of list) {
        const p = prev.get(r.id);
        if (!p && r.id !== this.myId) this.hud.feed(`<b style="color:${r.color}">${esc(r.name)}</b> joined`, false);
        else if (p && p.connected && !r.connected) this.hud.feed(`<b style="color:${r.color}">${esc(r.name)}</b> lost connection`, false);
        else if (p && !p.connected && r.connected && r.id !== this.myId) this.hud.feed(`<b style="color:${r.color}">${esc(r.name)}</b> reconnected`, false);
      }
      for (const [id, p] of prev) if (!this.roster.has(id) && id !== this.myId) this.hud.feed(`<b style="color:${p.color}">${esc(p.name)}</b> left`, false);
    }
    for (const r of this.remotes.values()) {
      const e = this.roster.get(r.id);
      if (e) r.avatar.setName(e.name, e.color);
    }
  }

  // ------------------------------------------------------------------ snapshots
  private onSnap(m: Extract<ServerMsg, { t: 'snap' }>) {
    const seen = new Set<number>();
    let myYaw: number | null = null;
    for (const [id, x, y, z, yaw, pitch, flags, slot] of m.p) {
      if (id === this.myId) { myYaw = yaw; continue; }
      seen.add(id);
      let r = this.remotes.get(id);
      if (!r) {
        const info = this.roster.get(id);
        const av = new Avatar(info?.name ?? '…', info?.color ?? '#ffffff');
        this.world.scene.add(av.root);
        r = new Remote(id, av);
        av.lastPos.set(x, y, z);
        r.pos.set(x, y, z);
        if (!(flags & PF.ALIVE)) av.root.visible = false;
        this.remotes.set(id, r);
      }
      r.frames.push({ t: m.st, x, y, z, yaw, pitch, flags, slot });
      while (r.frames.length > 2 && m.st - r.frames[1].t > 1500) r.frames.shift();
    }
    for (const [id, r] of this.remotes) {
      if (!seen.has(id)) { this.world.scene.remove(r.avatar.root); r.avatar.dispose(); this.remotes.delete(id); }
    }
    if (m.me) this.reconcile(m.me, myYaw);
  }

  private applyServerWeapon(w: SelfSnap['w']) {
    this.weapon = { slot: w[0], ammo: [w[1], w[2]], cooldown: w[3], reload: w[4], switchT: w[5], prevFire: !!w[6] };
  }

  private reconcile(me: SelfSnap, serverYaw: number | null) {
    const prevShield = this.shield;
    this.shield = me.sh;
    this.health = me.hp;
    if (this.shield > prevShield + 0.5 && prevShield < VITALS.shieldMax && !this.recharging && this.alive && !me.dead) {
      this.recharging = true;
      this.sfx.shieldRecharge();
    }
    if (this.shield >= VITALS.shieldMax || this.shield < prevShield) this.recharging = false;

    if (me.dead) {
      if (this.alive) { this.killerId = -1; this.onLocalDeath(); }
      this.respawnIn = me.rs;
      this.pending = [];
      this.move = { x: me.x, y: me.y, z: me.z, vx: 0, vy: 0, vz: 0, onGround: me.g };
      return;
    }
    if (!this.alive) {
      // (re)spawned: adopt the server's position and facing
      this.alive = true;
      this.move = { x: me.x, y: me.y, z: me.z, vx: me.vx, vy: me.vy, vz: me.vz, onGround: me.g };
      this.applyServerWeapon(me.w);
      this.slot = this.weapon.slot;
      if (serverYaw !== null) this.yaw = serverYaw;
      this.pitch = 0;
      this.pending = [];
      this.smooth.set(0, 0, 0);
      this.hud.death(false);
      this.viewmodel.setSlot(this.slot);
      this.effects.spawn(new THREE.Vector3(me.x, me.y, me.z));
      this.sfx.spawn();
      return;
    }
    const before = cloneMove(this.move);
    this.pending = this.pending.filter((p) => p.seq > me.seq);
    this.move = { x: me.x, y: me.y, z: me.z, vx: me.vx, vy: me.vy, vz: me.vz, onGround: me.g };
    this.applyServerWeapon(me.w);
    for (const p of this.pending) {
      stepPlayer(ARENA, this.move, p.b, p.yaw);
      stepWeapon(this.weapon, p.b, p.slot, SIM_DT);
    }
    const err = new THREE.Vector3(before.x - this.move.x, before.y - this.move.y, before.z - this.move.z);
    if (err.lengthSq() > 4) this.smooth.set(0, 0, 0);
    else this.smooth.add(err);
  }

  // ------------------------------------------------------------------ events
  private name(id: number) {
    const r = this.roster.get(id);
    return r ? `<b style="color:${r.color}">${esc(r.name)}</b>` : '<b>?</b>';
  }

  private onEvent(e: GameEvent) {
    if (e.k === 'shot') {
      const to = v3(e.h);
      const mine = e.s === this.myId;
      if (!mine) {
        const r = this.remotes.get(e.s);
        const from = r && r.avatar.root.visible ? r.avatar.muzzle.getWorldPosition(new THREE.Vector3()) : v3(e.o);
        this.effects.muzzle(from, e.w);
        this.effects.tracer(from, to, e.w);
        if (e.w === 1) this.sfx.lancer(from); else this.sfx.carbine(from);
      }
      if (e.v !== undefined) {
        const shieldUp = (e.sh ?? 0) > 0;
        this.effects.impact(to, e.w, shieldUp ? 'shield' : 'flesh');
        const victim = this.remotes.get(e.v);
        if (victim) {
          victim.avatar.hitShield(victim.shield > 0 && !shieldUp);
          victim.shield = e.sh ?? 0;
        }
        if (mine) { this.hud.hit(!!e.kill); this.sfx.hitmarker(!!e.hs); }
        if (e.v === this.myId) this.onLocalHit(e);
      } else if (!mine) {
        this.effects.impact(to, e.w, 'world');
      }
    } else if (e.k === 'kill') {
      const w = WEAPONS[e.w]?.short ?? '';
      const involved = e.killer === this.myId || e.victim === this.myId;
      this.hud.feed(`${this.name(e.killer)}<span class="w">[${w}${e.hs ? ' ✦' : ''}]</span>${this.name(e.victim)}`, involved);
      const r = this.remotes.get(e.victim);
      if (r) {
        r.avatar.die();
        this.effects.death(r.pos, this.roster.get(e.victim)?.color ?? '#fff');
        this.sfx.death(r.pos);
        r.shield = VITALS.shieldMax;
      }
      if (e.victim === this.myId) {
        this.killerId = e.killer;
        this.onLocalDeath();
      } else if (e.killer === this.myId) {
        this.sfx.killConfirm();
        this.streak++;
        this.multi = this.time - this.lastKillAt < 4 ? this.multi + 1 : 1;
        this.lastKillAt = this.time;
        const victimName = this.roster.get(e.victim)?.name ?? '';
        const medal = this.multi >= 3 ? 'TRIPLE STRIKE' : this.multi === 2 ? 'DOUBLE STRIKE'
          : this.streak === 5 ? 'UNSTOPPABLE ×5' : this.streak === 10 ? 'LEGENDARY ×10' : e.hs ? `HEADSHOT · ${victimName}` : `ELIMINATED · ${victimName}`;
        this.hud.medal(medal.toUpperCase());
      }
    } else if (e.k === 'spawn') {
      const r = this.remotes.get(e.id);
      if (r) { r.spawnFx = true; r.shield = VITALS.shieldMax; }
    }
  }

  private onLocalHit(e: Extract<GameEvent, { k: 'shot' }>) {
    const shooter = this.remotes.get(e.s);
    const src = shooter ? shooter.pos : v3(e.o);
    // angle of attacker relative to view direction (0 = ahead, +right)
    const dx = src.x - this.move.x, dz = src.z - this.move.z;
    const fwdX = -Math.sin(this.yaw), fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
    this.hud.damageFrom(Math.atan2(dx * rightX + dz * rightZ, dx * fwdX + dz * fwdZ));
    const hadShield = this.shield > 0;
    if ((e.sh ?? 0) > 0) { this.sfx.shieldHit(); this.hud.shieldHit(); }
    else if (hadShield) { this.sfx.shieldBreak(); this.hud.shieldHit(); }
    else this.sfx.healthHit();
    this.shield = e.sh ?? this.shield;
    this.health = e.hp ?? this.health;
    this.recharging = false;
    this.recoil += 0.012;
  }

  private deathText() {
    return this.killerId >= 0 && this.killerId !== this.myId ? `Eliminated by ${this.name(this.killerId)}` : 'Eliminated';
  }

  private onLocalDeath() {
    if (!this.alive) { this.hud.death(true, this.deathText()); return; }
    this.alive = false;
    this.streak = 0;
    this.deathPos.set(this.move.x, this.move.y, this.move.z);
    this.effects.death(this.deathPos, this.roster.get(this.myId)?.color ?? '#3fa7ff');
    this.sfx.death();
    this.respawnIn = 3;
    this.hud.death(true, this.deathText(), this.respawnIn);
  }

  // ------------------------------------------------------------------ local shooting (cosmetic prediction)
  private localShot() {
    const def = WEAPONS[this.weapon.slot];
    const eye = { x: this.move.x, y: this.move.y + PLAYER.eye, z: this.move.z };
    const d = aimDir(this.yaw, this.pitch);
    const worldT = rayWorld(ARENA, eye, d, def.range);
    const hit = rayPlayers(eye, d, this.targets(), worldT);
    const t = hit ? hit.t : worldT;
    const end = new THREE.Vector3(eye.x + d.x * t, eye.y + d.y * t, eye.z + d.z * t);
    // tracer starts a little ahead of the camera so it never smears across the view
    const from = this.world.camera.localToWorld(new THREE.Vector3(0.16, -0.14, -1.6));
    this.effects.tracer(from, end, this.weapon.slot);
    this.effects.muzzle(from, this.weapon.slot);
    if (!hit && t < def.range) this.effects.impact(end, this.weapon.slot, 'world');
    this.viewmodel.fire();
    if (this.weapon.slot === 1) this.sfx.lancer(); else this.sfx.carbine();
    this.recoil += this.weapon.slot === 1 ? 0.03 : 0.006;
  }

  private targets(): HitTarget[] {
    const out: HitTarget[] = [];
    for (const r of this.remotes.values()) if (r.flags & PF.ALIVE && !r.avatar.isDying) out.push({ id: r.id, x: r.pos.x, y: r.pos.y, z: r.pos.z });
    return out;
  }

  // ------------------------------------------------------------------ frame
  frame(dt: number) {
    this.time += dt;
    if (!this.active) {
      // idle menu camera: slow orbit over the arena
      const a = this.time * 0.05;
      this.world.camera.position.set(Math.sin(a) * 42, 18, Math.cos(a) * 42);
      this.world.camera.lookAt(0, 3, 0);
      this.effects.update(dt);
      return;
    }
    const playing = this.match?.state === 'playing';

    // look
    const [lx, ly] = this.input.consumeLook();
    this.look = [lx, ly];
    const sens = this.settings.sensitivity * 0.0022;
    this.yaw -= lx * sens;
    this.pitch -= ly * sens * (this.settings.invertY ? -1 : 1);
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch));
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));

    const req = this.input.consumeSlot();
    if (req !== null && this.alive) {
      const next = req === 'next' ? (this.slot + 1) % WEAPONS.length : req;
      if (next !== this.slot) { this.slot = next; this.sfx.weaponSwitch(); }
    }

    // fixed-step input + prediction
    this.acc = Math.min(this.acc + dt, SIM_DT * 8);
    const outbox: InputTuple[] = [];
    while (this.acc >= SIM_DT) {
      this.acc -= SIM_DT;
      const raw = this.input.buttons();
      const b = this.alive && playing ? raw : 0;
      this.seq++;
      const vt = Math.round(this.net.serverNow() - INTERP_DELAY_MS);
      outbox.push([this.seq, raw, +this.yaw.toFixed(4), +this.pitch.toFixed(4), this.slot, vt]);
      if (this.alive) {
        const wasGround = this.move.onGround, vy = this.move.vy;
        stepPlayer(ARENA, this.move, b, this.yaw);
        const reloadBefore = this.weapon.reload, slotBefore = this.weapon.slot;
        const fired = stepWeapon(this.weapon, b, this.slot, SIM_DT);
        if (fired) this.localShot();
        if (this.weapon.reload > 0 && reloadBefore === 0) this.sfx.reload();
        if (this.weapon.slot !== slotBefore) this.viewmodel.setSlot(this.weapon.slot);
        if (b & BTN.FIRE && this.weapon.ammo[this.weapon.slot] === 0 && this.weapon.reload === 0 && !this.weapon.prevFire) this.sfx.dryFire();
        if (this.move.onGround) {
          const sp = Math.hypot(this.move.vx, this.move.vz);
          this.footDist += sp * SIM_DT;
          const sprint = isSprinting(b);
          if (this.footDist > (sprint ? 2.8 : 2.2)) { this.footDist = 0; this.sfx.footstep(sprint); }
          if (!wasGround && vy < -7) this.sfx.land();
        }
        this.pending.push({ seq: this.seq, b, yaw: this.yaw, slot: this.slot });
      }
    }
    if (this.pending.length > 240) this.pending.splice(0, this.pending.length - 240);
    if (outbox.length) this.net.send({ t: 'in', i: outbox });

    this.updateRemotes(dt);
    this.updateCamera(dt);
    this.viewmodel.setSlot(this.weapon.slot);
    this.viewmodel.update(dt, {
      speed: Math.hypot(this.move.vx, this.move.vz), sprint: this.alive && isSprinting(this.input.buttons()) && this.move.onGround,
      onGround: this.move.onGround, look: this.look, reload: this.weapon.reload, reloadTotal: WEAPONS[this.weapon.slot].reload,
      switchT: this.weapon.switchT, cooldown: this.weapon.cooldown, visible: this.alive,
    });
    this.effects.update(dt);
    this.updateHud(dt);
  }

  private updateRemotes(dt: number) {
    const rt = this.net.serverNow() - INTERP_DELAY_MS;
    for (const r of this.remotes.values()) {
      const f = r.frames;
      if (!f.length) continue;
      let a = f[0], b = f[f.length - 1];
      for (let i = f.length - 1; i > 0; i--) {
        if (f[i - 1].t <= rt) { a = f[i - 1]; b = f[i]; break; }
      }
      const k = b.t > a.t ? Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t))) : 1;
      const teleport = Math.hypot(b.x - a.x, b.z - a.z) > 6;
      const src = teleport ? (k < 1 ? a : b) : null;
      if (src) { r.pos.set(src.x, src.y, src.z); r.yaw = src.yaw; r.pitch = src.pitch; }
      else {
        r.pos.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
        r.yaw = lerpAngle(a.yaw, b.yaw, k);
        r.pitch = a.pitch + (b.pitch - a.pitch) * k;
      }
      const cur = k < 0.5 ? a : b;
      r.flags = cur.flags;
      const aliveNow = (cur.flags & PF.ALIVE) !== 0;
      if (aliveNow && (r.avatar.isDying || !r.avatar.root.visible)) {
        r.avatar.revive();
        r.avatar.lastPos.copy(r.pos);
        if (r.spawnFx) { this.effects.spawn(r.pos); r.spawnFx = false; }
      } else if (!aliveNow && !r.avatar.isDying) {
        r.avatar.root.visible = false;
      }
      r.avatar.setWeapon(cur.slot);
      r.avatar.protectedPulse = (cur.flags & PF.PROTECTED) !== 0;
      r.avatar.update(dt, r.pos, r.yaw, r.pitch, (cur.flags & PF.GROUND) !== 0, (cur.flags & PF.SPRINT) !== 0, this.time);
    }
  }

  private updateCamera(dt: number) {
    const cam = this.world.camera;
    this.smooth.multiplyScalar(Math.exp(-dt * 14));
    this.recoil *= Math.exp(-dt * 10);
    if (this.alive) {
      cam.position.set(this.move.x + this.smooth.x, this.move.y + PLAYER.eye + this.smooth.y, this.move.z + this.smooth.z);
      cam.rotation.set(this.pitch + this.recoil, this.yaw, 0, 'YXZ');
      const fov = this.settings.fov + (this.alive && isSprinting(this.input.buttons()) && Math.hypot(this.move.vx, this.move.vz) > 7 ? 6 : 0);
      if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 8)); cam.updateProjectionMatrix(); }
    } else {
      // death cam: orbit above where we fell, looking toward the killer
      const a = this.time * 0.35;
      this.tmp.set(this.deathPos.x + Math.sin(a) * 4.5, this.deathPos.y + 4, this.deathPos.z + Math.cos(a) * 4.5);
      cam.position.lerp(this.tmp, 1 - Math.exp(-dt * 4));
      const killer = this.remotes.get(this.killerId);
      const target = killer && killer.avatar.root.visible ? killer.pos.clone().setY(killer.pos.y + 1) : this.deathPos.clone().setY(this.deathPos.y + 0.5);
      cam.lookAt(target);
    }
    this.sfx.listener = { x: cam.position.x, y: cam.position.y, z: cam.position.z, yaw: this.yaw };
  }

  private updateHud(dt: number) {
    this.hud.setVitals(this.alive ? this.shield : 0, this.alive ? this.health : 0);
    this.hud.setWeapon(this.weapon.slot, this.weapon.ammo[this.weapon.slot], this.weapon.reload > 0);
    this.hudTimer -= dt;
    if (this.hudTimer > 0) return;
    this.hudTimer = 0.1;
    const roster = [...this.roster.values()];
    const me = this.roster.get(this.myId);
    const tl = this.match ? Math.max(0, Math.ceil((this.match.endsAt - this.net.serverNow()) / 1000)) : 0;
    if (this.match) this.hud.setMatch(tl, this.match.state, me?.kills ?? 0, this.match.scoreLimit, roster, this.myId);
    this.hud.scoreboard(this.input.scoreboardHeld && this.match?.state === 'playing', roster, this.myId);
    this.hud.results(this.match?.state === 'ended' ? this.match : null, this.myId, tl);
    if (!this.alive) {
      this.respawnIn = Math.max(0, this.respawnIn - 0.1);
      this.hud.death(this.match?.state === 'playing', undefined, this.respawnIn);
    }
    this.hud.netWarning(performance.now() - this.net.lastMessageAt > 1500);
    // red crosshair when aiming at an enemy
    if (this.alive) {
      const eye = { x: this.move.x, y: this.move.y + PLAYER.eye, z: this.move.z };
      const d = aimDir(this.yaw, this.pitch);
      const range = WEAPONS[this.weapon.slot].range;
      const hit = rayPlayers(eye, d, this.targets(), rayWorld(ARENA, eye, d, range));
      this.hud.setTargeting(!!hit);
    }
  }
}
