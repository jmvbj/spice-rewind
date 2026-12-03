// Short retro CRT chirp via Web Audio. The AudioContext is created lazily and resumed on the
// first user gesture (autoplay policy), so a beep before any interaction is silently skipped.
let ctx: AudioContext | null = null;
let unlockInstalled = false;

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor: typeof AudioContext | undefined =
    typeof window !== "undefined"
      ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch (e) {
    console.error("beep: cannot create AudioContext:", e);
    return null;
  }
  return ctx;
}

/** Resumes audio on the first click/key press. Returns a remover. */
export function installAudioUnlock(): () => void {
  if (typeof window === "undefined" || unlockInstalled) return () => undefined;
  unlockInstalled = true;
  const unlock = (): void => {
    const c = getCtx();
    if (c && c.state === "suspended") {
      c.resume().catch((e: unknown) => console.error("beep: resume failed:", e));
    }
    remove();
  };
  const remove = (): void => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    unlockInstalled = false;
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  return remove;
}

/** ~120 ms square-wave chirp, 880 Hz sliding to 440 Hz, low volume. */
export function playBeep(): void {
  const c = getCtx();
  if (!c || c.state !== "running") return;
  try {
    const t0 = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(880, t0);
    osc.frequency.linearRampToValueAtTime(440, t0 + 0.12);
    gain.gain.setValueAtTime(0.05, t0);
    gain.gain.linearRampToValueAtTime(0.0001, t0 + 0.12);
    osc.connect(gain).connect(c.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + 0.13);
  } catch (e) {
    console.error("beep: playback failed:", e);
  }
}
