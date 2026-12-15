import type { TableSound } from "../presenter/ports";

type Sound = TableSound | "key" | "invalid";

// Start offsets in 400 ms slots.
const takes: Record<Sound, number[]> = {
  shuffle: [0],
  deal: [1, 2, 3, 4, 5],
  lift: [6, 7, 8],
  tuck: [9, 10, 11],
  land: [12, 13, 14, 15],
  flip: [16, 17, 18],
  sweep: [19, 20],
  packet: [21, 22],
  key: [23],
  action: [24],
  invalid: [25],
  turn: [26],
  round: [27],
  win: [28],
  finish: [29],
};

class AudioEngine {
  private ctx?: AudioContext;
  private enabled = false;
  private music?: HTMLAudioElement;
  private musicVolume = 0;
  private activated = false;
  private bank?: AudioBuffer;
  private loading = false;
  private voices = new Set<AudioBufferSourceNode>();
  private previous = new Map<Sound, number>();
  private lastContact = -Infinity;
  private lastSound = -Infinity;
  private lastError = -Infinity;

  private async load(ctx: AudioContext) {
    if (this.bank || this.loading) return;
    this.loading = true;
    try {
      const file = await fetch(new URL("../audio/table.mp3", import.meta.url));
      this.bank = await ctx.decodeAudioData(await file.arrayBuffer());
    } catch {
      // A missing decoder or file must never interrupt a game.
    } finally {
      this.loading = false;
    }
  }

  private gesture = () => {
    this.activated = true;
    this.unlock();
  };

  private unlock = () => {
    if (!this.activated || document.hidden) return;
    if (this.musicVolume > 0) {
      // Stream the score. Decoding the full track into a stereo buffer
      // would keep over 40 MB in memory on a phone.
      if (!this.music) {
        this.music = new Audio(
          new URL("../audio/evening.mp3", import.meta.url).href
        );
        this.music.loop = true;
      }
      this.music.volume = this.musicVolume;
      if (this.music.paused) void this.music.play().catch(() => {});
    }
    if (!this.enabled) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.ctx.onstatechange = () => {
          if (this.ctx?.state !== "running") this.stop();
        };
      }
      const ctx = this.ctx;
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
      void this.load(ctx);
    } catch {
      // Web Audio can be unavailable in an embedded browser.
    }
  };

  private pauseEffects() {
    this.stop();
    void this.ctx?.suspend().catch(() => {});
  }

  private pause = () => {
    this.music?.pause();
    this.pauseEffects();
  };

  private visibility = () => {
    if (document.hidden) this.pause();
    else this.unlock();
  };

  listen() {
    const gestures = ["pointerdown", "pointerup", "keydown", "click"];
    for (const event of gestures)
      window.addEventListener(event, this.gesture, true);
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.pause);
    window.addEventListener("pageshow", this.visibility);
    return () => {
      for (const event of gestures)
        window.removeEventListener(event, this.gesture, true);
      document.removeEventListener("visibilitychange", this.visibility);
      window.removeEventListener("pagehide", this.pause);
      window.removeEventListener("pageshow", this.visibility);
      this.pause();
    };
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    else this.pauseEffects();
  }

  setMusic(percent: number) {
    this.musicVolume = percent > 0 ? Math.min(1, percent / 100) : 0;
    if (this.musicVolume) this.unlock();
    else this.music?.pause();
  }

  stop() {
    for (const voice of this.voices) voice.stop();
    this.voices.clear();
    this.lastContact = this.lastSound = this.lastError = -Infinity;
  }

  play(sound: Sound) {
    const ctx = this.ctx;
    if (
      !this.enabled ||
      document.hidden ||
      !this.bank ||
      ctx?.state !== "running"
    )
      return;
    const time = ctx.currentTime;
    if (
      sound === "lift" ||
      sound === "sweep" ||
      sound === "key" ||
      sound === "action" ||
      sound === "turn"
    ) {
      // Keep the landing when the next hand moves almost at once.
      if (time - this.lastSound < 0.095) return;
    } else if (sound === "invalid") {
      if (time - this.lastError < 0.45) return;
      this.lastError = time;
    } else if (sound === "shuffle") {
      this.lastContact = time + 0.19;
    } else {
      if (time - this.lastContact < 0.115) return;
      this.lastContact = time;
    }
    this.lastSound = time;
    const choices = takes[sound];
    let index = Math.floor(Math.random() * choices.length);
    if (index === this.previous.get(sound))
      index = (index + 1) % choices.length;
    this.previous.set(sound, index);
    const voice = ctx.createBufferSource();
    voice.buffer = this.bank;
    voice.playbackRate.value = 0.955 + Math.random() * 0.09;
    voice.connect(ctx.destination);
    this.voices.add(voice);
    voice.onended = () => this.voices.delete(voice);
    voice.start(time, choices[index] * 0.4, 0.4);
  }
}

export const sfx = new AudioEngine();
