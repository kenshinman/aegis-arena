import { JoinMode } from '../../shared/protocol';
import { Sfx } from './audio';
import { Game } from './game';
import { Hud } from './hud';
import { Input } from './input';
import { JoinError, Net } from './net';
import { loadSettings, saveSettings } from './settings';
import { World } from './world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  landing: $('landing'), name: $<HTMLInputElement>('nameInput'), code: $<HTMLInputElement>('codeInput'),
  quick: $<HTMLButtonElement>('quickBtn'), create: $<HTMLButtonElement>('createBtn'), join: $<HTMLButtonElement>('joinBtn'),
  error: $('landingError'), mobile: $('mobileNote'),
  loading: $('loading'), loadingText: $('loadingText'), loadingCancel: $('loadingCancel'),
  ctp: $('clickToPlay'), ctpRoom: $('ctpRoom'), controls: $('controls'), controlsOk: $('controlsOk'),
  pause: $('pause'), pauseRoom: $('pauseRoom'), resume: $('resumeBtn'), leave: $('leaveBtn'), controlsBtn: $('controlsBtn'),
  sens: $<HTMLInputElement>('sens'), fov: $<HTMLInputElement>('fov'), vol: $<HTMLInputElement>('vol'), invertY: $<HTMLInputElement>('invertY'),
  sensVal: $('sensVal'), fovVal: $('fovVal'), volVal: $('volVal'),
  reconnect: $('reconnect'), reconnectText: $('reconnectText'), giveUp: $('reconnectGiveUp'),
};

const settings = loadSettings();
const canvas = $<HTMLCanvasElement>('view');
let world: World;
try {
  world = new World(canvas);
} catch (err) {
  ui.landing.querySelector('.panel')!.innerHTML = '<h2>WEBGL UNAVAILABLE</h2><p>Your browser could not start WebGL, which Aegis Arena needs. Try another browser or enable hardware acceleration.</p>';
  throw err;
}
const hud = new Hud();
const sfx = new Sfx();
const net = new Net();
const input = new Input(canvas);
const game = new Game(world, hud, sfx, net, input, settings);
world.setFov(settings.fov);
sfx.setVolume(settings.volume);

type Screen = 'landing' | 'loading' | 'ctp' | 'playing' | 'paused' | 'controls' | 'reconnect';
let screen: Screen = 'landing';
let joining = false;

function show(s: Screen) {
  screen = s;
  ui.landing.classList.toggle('hidden', s !== 'landing');
  ui.loading.classList.toggle('hidden', s !== 'loading');
  ui.ctp.classList.toggle('hidden', s !== 'ctp');
  ui.pause.classList.toggle('hidden', s !== 'paused');
  ui.controls.classList.toggle('hidden', s !== 'controls');
  ui.reconnect.classList.toggle('hidden', s !== 'reconnect');
  hud.show(game.active && s !== 'landing' && s !== 'loading');
  input.enabled = s === 'playing';
}

// ------------------------------------------------------------------ landing
ui.name.value = settings.name;
const params = new URLSearchParams(location.search);
const invite = params.get('room');
if (invite) ui.code.value = invite.toUpperCase().slice(0, 5);
const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
if (touchOnly) ui.mobile.classList.remove('hidden');

function landingError(msg: string | null) {
  ui.error.textContent = msg ?? '';
  ui.error.classList.toggle('hidden', !msg);
}

function readName(): string | null {
  const n = ui.name.value.trim();
  if (!n) { landingError('Enter a display name first.'); ui.name.focus(); return null; }
  settings.name = n;
  saveSettings(settings);
  return n;
}

async function join(mode: JoinMode, code?: string) {
  if (joining) return;
  const name = readName();
  if (!name) return;
  if (mode === 'join' && !/^[A-Z0-9]{5}$/.test(code || '')) {
    landingError('Room codes are 5 letters/numbers.');
    ui.code.focus();
    return;
  }
  sfx.init();
  sfx.ui();
  landingError(null);
  joining = true;
  ui.loadingText.textContent = mode === 'quick' ? 'Finding a match…' : mode === 'create' ? 'Creating room…' : `Joining ${code}…`;
  show('loading');
  try {
    const welcome = await net.connect({ name, mode, code });
    ui.loadingText.textContent = 'Deploying to Skyforge…';
    game.start(welcome);
    history.replaceState(null, '', `?room=${welcome.code}`);
    ui.ctpRoom.textContent = `${welcome.priv ? 'PRIVATE ROOM' : 'PUBLIC MATCH'} · ${welcome.code}`;
    updatePauseRoom();
    if (!settings.seenControls) { settings.seenControls = true; saveSettings(settings); show('controls'); }
    else show('ctp');
  } catch (err) {
    const msg = err instanceof JoinError ? err.message : 'Something went wrong while joining.';
    show('landing');
    landingError(msg);
  } finally {
    joining = false;
  }
}

ui.quick.onclick = () => join('quick');
ui.create.onclick = () => join('create');
ui.join.onclick = () => join('join', ui.code.value.trim().toUpperCase());
ui.code.addEventListener('input', () => { ui.code.value = ui.code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
ui.code.addEventListener('keydown', (e) => { if (e.key === 'Enter') ui.join.click(); });
ui.name.addEventListener('keydown', (e) => { if (e.key === 'Enter') (ui.code.value ? ui.join : ui.quick).click(); });

// ------------------------------------------------------------------ in-game screens
function updatePauseRoom() {
  const link = `${location.origin}${location.pathname}?room=${game.code}`;
  ui.pauseRoom.innerHTML = `Room code <b>${game.code}</b><button id="copyLink">COPY INVITE LINK</button>`;
  $('copyLink').onclick = async () => {
    try { await navigator.clipboard.writeText(link); hud.toast('Invite link copied'); }
    catch { hud.toast(link, 6000); }
  };
}

ui.ctp.onclick = () => { sfx.init(); input.lock(); };
ui.controlsOk.onclick = () => { sfx.ui(); show(game.active ? 'ctp' : 'landing'); };
ui.controlsBtn.onclick = () => { sfx.ui(); show('controls'); };
ui.resume.onclick = () => { sfx.ui(); input.lock(); };
ui.leave.onclick = () => leaveMatch();

input.onLockChange = (locked) => {
  if (locked) { if (game.active) show('playing'); }
  else if (screen === 'playing') show('paused');
  else if (screen === 'ctp') hud.toast('Click again to capture the mouse');
};
input.onEscape = () => {
  if (screen === 'playing') { show('paused'); }
  else if (screen === 'paused') { input.lock(); }
  else if (screen === 'controls' && game.active) show('paused');
};

function leaveMatch() {
  net.leave();
  game.stop();
  input.unlock();
  history.replaceState(null, '', location.pathname);
  show('landing');
}

// settings controls
function bindSettings() {
  ui.sens.value = String(settings.sensitivity);
  ui.fov.value = String(settings.fov);
  ui.vol.value = String(settings.volume);
  ui.invertY.checked = settings.invertY;
  const refresh = () => {
    ui.sensVal.textContent = settings.sensitivity.toFixed(2);
    ui.fovVal.textContent = `${settings.fov}°`;
    ui.volVal.textContent = `${Math.round(settings.volume * 100)}%`;
  };
  ui.sens.oninput = () => { settings.sensitivity = +ui.sens.value; refresh(); saveSettings(settings); };
  ui.fov.oninput = () => { settings.fov = +ui.fov.value; world.setFov(settings.fov); refresh(); saveSettings(settings); };
  ui.vol.oninput = () => { settings.volume = +ui.vol.value; sfx.setVolume(settings.volume); refresh(); saveSettings(settings); };
  ui.invertY.onchange = () => { settings.invertY = ui.invertY.checked; saveSettings(settings); };
  refresh();
}
bindSettings();

// ------------------------------------------------------------------ networking glue
net.onMessage = (m) => game.onMessage(m);

let reconnecting = false;
net.onDrop = () => {
  if (!game.active || reconnecting) return;
  void reconnect();
};

async function reconnect() {
  reconnecting = true;
  input.unlock();
  show('reconnect');
  const delays = [500, 1000, 2000, 3000, 5000, 8000];
  for (let i = 0; i < delays.length && reconnecting; i++) {
    ui.reconnectText.textContent = `Reconnecting to room ${game.code}… (attempt ${i + 1}/${delays.length})`;
    await new Promise((r) => setTimeout(r, delays[i]));
    if (!reconnecting) return;
    try {
      const welcome = await net.connect({ name: settings.name, mode: 'resume', token: game.token }, 6000);
      game.start(welcome);
      reconnecting = false;
      hud.toast('Reconnected');
      show('ctp');
      return;
    } catch (err) {
      if (err instanceof JoinError && err.code !== 'NETWORK') {
        reconnecting = false;
        game.stop();
        show('landing');
        landingError(`${err.message} Rejoin with the room code to continue.`);
        return;
      }
    }
  }
  if (reconnecting) {
    reconnecting = false;
    const code = game.code;
    game.stop();
    show('landing');
    ui.code.value = code;
    landingError('Lost connection to the game server. Check your connection and try again.');
  }
}
ui.giveUp.onclick = () => { reconnecting = false; net.close(); game.stop(); show('landing'); };

addEventListener('beforeunload', () => net.leave());

// ------------------------------------------------------------------ loop
let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  game.frame(dt);
  world.render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
show('landing');

// automation hook for testing (?debug)
if (params.has('debug')) {
  (window as any).aegis = {
    game, input, net,
    aim(yaw: number, pitch = 0) { game.yaw = yaw; game.pitch = pitch; },
    hold(code: string, down: boolean) { input.debugHold(code, down); },
    play() { show('playing'); },
  };
}
