import { VITALS, WEAPONS } from '../../shared/constants';
import { MatchInfo, RosterEntry } from '../../shared/protocol';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export class Hud {
  private el = {
    hud: $('hud'), vitals: $('vitals'), shield: $('shieldFill'), health: $('healthFill'),
    timer: $('timer'), myKills: $('myKills'), scoreLimit: $('scoreLimit'), leader: $('leaderLine'),
    roomTag: $('roomTag'), feed: $('feed'), crosshair: $('crosshair'), hitmarker: $('hitmarker'),
    dmgRing: $('dmgRing'), medal: $('medal'), weaponName: $('weaponName'), ammoCount: $('ammoCount'),
    ammoMag: $('ammoMag'), pips: $('ammoPips'), reload: $('reloadHint'), slots: $('weaponSlots'),
    vignette: $('vignette'), shieldFlash: $('shieldFlash'), netWarn: $('netWarn'),
    death: $('death'), deathBy: $('deathBy'), deathTimer: $('deathTimer'),
    scoreboard: $('scoreboard'), sbBody: $('sbBody'), sbRoom: $('sbRoom'),
    results: $('results'), resultTitle: $('resultTitle'), resultBody: $('resultBody'), resultNext: $('resultNext'),
    toast: $('toast'),
  };
  private lastAmmoKey = '';
  private lastSlot = -1;
  private toastTimer = 0;

  show(on: boolean) { this.el.hud.classList.toggle('hidden', !on); }

  setRoom(code: string, priv: boolean) {
    this.el.roomTag.innerHTML = `${priv ? 'PRIVATE ROOM' : 'PUBLIC MATCH'} <b>${esc(code)}</b>`;
    this.el.sbRoom.textContent = `· ${code}`;
  }

  setVitals(shield: number, health: number) {
    this.el.shield.style.transform = `scaleX(${Math.max(0, shield / VITALS.shieldMax)})`;
    this.el.health.style.transform = `scaleX(${Math.max(0, health / VITALS.healthMax)})`;
    this.el.vitals.classList.toggle('broken', shield <= 0.5 && health > 0);
    this.el.vignette.style.opacity = String(health < 100 ? Math.min(0.9, (1 - health / 100) * 1.1) : 0);
  }

  setWeapon(slot: number, ammo: number, reloading: boolean) {
    const def = WEAPONS[slot];
    const key = `${slot}:${ammo}:${reloading}`;
    if (key === this.lastAmmoKey) return;
    this.lastAmmoKey = key;
    if (slot !== this.lastSlot) {
      this.lastSlot = slot;
      this.el.weaponName.textContent = def.name.toUpperCase();
      this.el.crosshair.dataset.weapon = String(slot);
      this.el.pips.classList.toggle('big', slot === 1);
      this.el.pips.innerHTML = '<i></i>'.repeat(def.mag);
      this.el.slots.querySelectorAll('span').forEach((s) => s.classList.toggle('on', s.dataset.slot === String(slot)));
    }
    this.el.ammoCount.textContent = String(ammo);
    this.el.ammoMag.textContent = `/ ${def.mag}`;
    this.el.pips.querySelectorAll('i').forEach((p, i) => p.classList.toggle('spent', i >= ammo));
    this.el.reload.classList.toggle('on', reloading);
    this.el.reload.textContent = reloading ? 'RELOADING' : '';
  }

  setMatch(tl: number, state: 'playing' | 'ended', myKills: number, scoreLimit: number, roster: RosterEntry[], myId: number) {
    const m = Math.floor(tl / 60), s = tl % 60;
    this.el.timer.textContent = state === 'playing' ? `${m}:${String(s).padStart(2, '0')}` : '—:—';
    this.el.timer.classList.toggle('low', state === 'playing' && tl <= 30);
    this.el.myKills.textContent = String(myKills);
    this.el.scoreLimit.textContent = String(scoreLimit);
    const leader = [...roster].sort((a, b) => b.kills - a.kills)[0];
    this.el.leader.textContent = leader && leader.id !== myId && leader.kills > 0 ? `· LEADER ${leader.name} ${leader.kills}` : leader && leader.id === myId && leader.kills > 0 ? '· YOU LEAD' : '';
  }

  setTargeting(on: boolean) { this.el.crosshair.classList.toggle('target', on); }

  hit(kill: boolean) {
    const h = this.el.hitmarker;
    h.classList.remove('show');
    void h.offsetWidth;
    h.classList.toggle('kill', kill);
    h.classList.add('show');
  }

  /** angle: radians, 0 = attacker straight ahead, positive = to the right */
  damageFrom(angle: number) {
    const d = document.createElement('div');
    d.style.transform = `rotate(${angle}rad)`;
    this.el.dmgRing.appendChild(d);
    setTimeout(() => d.remove(), 1000);
  }

  shieldHit() {
    const f = this.el.shieldFlash;
    f.classList.remove('on');
    void f.offsetWidth;
    f.classList.add('on');
  }

  medal(text: string) {
    const m = this.el.medal;
    m.textContent = text;
    m.classList.remove('show');
    void m.offsetWidth;
    m.classList.add('show');
  }

  feed(html: string, mine: boolean) {
    const d = document.createElement('div');
    d.innerHTML = html;
    if (mine) d.classList.add('mine');
    this.el.feed.appendChild(d);
    while (this.el.feed.children.length > 6) this.el.feed.firstChild!.remove();
    setTimeout(() => d.remove(), 6000);
  }

  death(show: boolean, killer?: string, seconds?: number) {
    this.el.death.classList.toggle('hidden', !show);
    if (!show) return;
    if (killer !== undefined) this.el.deathBy.innerHTML = killer;
    if (seconds !== undefined) this.el.deathTimer.textContent = seconds > 0 ? `RESPAWNING IN ${Math.ceil(seconds)}` : 'RESPAWNING…';
  }

  scoreboard(show: boolean, roster: RosterEntry[], myId: number) {
    this.el.scoreboard.classList.toggle('hidden', !show);
    if (!show) return;
    this.el.sbBody.innerHTML = this.rows(roster, myId, true);
  }

  private rows(roster: RosterEntry[], myId: number, ping: boolean) {
    return [...roster].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).map((p, i) => `
      <tr class="${p.id === myId ? 'me' : ''} ${p.connected ? '' : 'off'}">
        <td class="num">${i + 1}</td>
        <td><span class="swatch" style="background:${p.color}"></span>${esc(p.name)}${p.connected ? '' : ' <span class="dim">(reconnecting)</span>'}</td>
        <td class="num">${p.kills}</td><td class="num">${p.deaths}</td>${ping ? `<td class="num">${p.ping || '—'}</td>` : ''}
      </tr>`).join('');
  }

  results(match: MatchInfo | null, myId: number, secondsLeft: number) {
    this.el.results.classList.toggle('hidden', !match);
    if (!match || !match.results) return;
    const winner = match.results.find((r) => r.id === match.winner);
    this.el.resultTitle.textContent = match.winner === myId ? 'VICTORY' : winner ? `${winner.name.toUpperCase()} WINS` : 'MATCH OVER';
    this.el.resultBody.innerHTML = this.rows(match.results, myId, false);
    this.el.resultNext.textContent = `Next match in ${Math.max(0, Math.ceil(secondsLeft))}s`;
  }

  netWarning(on: boolean) { this.el.netWarn.classList.toggle('hidden', !on); }

  toast(text: string, ms = 2600) {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.add('hidden'), ms);
  }
}
