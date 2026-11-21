import { BTN } from '../../shared/constants';

/** Keyboard + mouse state with pointer lock. */
export class Input {
  private keys = new Set<string>();
  private mouseDown = false;
  private lookX = 0;
  private lookY = 0;
  private slotRequest: number | 'next' | null = null;
  locked = false;
  enabled = false;
  onLockChange: (locked: boolean) => void = () => {};
  onEscape: () => void = () => {};
  scoreboardHeld = false;

  constructor(private canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Tab') { e.preventDefault(); this.scoreboardHeld = true; }
      if (e.code === 'Escape' && !this.locked) this.onEscape();
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code === 'Digit1') this.slotRequest = 0;
      if (e.code === 'Digit2') this.slotRequest = 1;
      if (e.code === 'KeyQ') this.slotRequest = 'next';
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Tab') this.scoreboardHeld = false;
      this.keys.delete(e.code);
    });
    addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; this.scoreboardHeld = false; });
    canvas.addEventListener('mousedown', (e) => { if (e.button === 0) this.mouseDown = true; });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseDown = false; });
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // guard against the occasional huge spike some browsers emit on lock
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.lookX += e.movementX;
      this.lookY += e.movementY;
    });
    addEventListener('wheel', (e) => { if (this.locked && Math.abs(e.deltaY) > 0) this.slotRequest = 'next'; }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) { this.mouseDown = false; this.keys.clear(); }
      this.onLockChange(this.locked);
    });
    document.addEventListener('pointerlockerror', () => this.onLockChange(false));
  }

  lock() {
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => this.onLockChange(false));
    } catch { this.onLockChange(false); }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  consumeLook(): [number, number] {
    const r: [number, number] = [this.lookX, this.lookY];
    this.lookX = 0; this.lookY = 0;
    return r;
  }

  consumeSlot(): number | 'next' | null {
    const s = this.slotRequest;
    this.slotRequest = null;
    return s;
  }

  buttons(): number {
    if (!this.enabled) return 0;
    const k = this.keys;
    let b = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) b |= BTN.FWD;
    if (k.has('KeyS') || k.has('ArrowDown')) b |= BTN.BACK;
    if (k.has('KeyA') || k.has('ArrowLeft')) b |= BTN.LEFT;
    if (k.has('KeyD') || k.has('ArrowRight')) b |= BTN.RIGHT;
    if (k.has('Space')) b |= BTN.JUMP;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) b |= BTN.SPRINT;
    if (k.has('KeyR')) b |= BTN.RELOAD;
    if (this.mouseDown) b |= BTN.FIRE;
    return b;
  }

  /** Test/debug hook: force buttons held (used by ?debug automation). */
  debugHold(code: string, down: boolean) {
    if (code === 'Mouse0') this.mouseDown = down;
    else if (down) this.keys.add(code); else this.keys.delete(code);
  }
}
