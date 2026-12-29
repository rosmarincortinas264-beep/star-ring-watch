(() => {
  "use strict";

  const canvas = document.getElementById("arena");
  if (!canvas) return;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  const el = {
    wrap: document.getElementById("arena-wrap"),
    overlay: document.getElementById("game-overlay"),
    overlayKicker: document.getElementById("overlay-kicker"),
    overlayTitle: document.getElementById("overlay-title"),
    overlayCopy: document.getElementById("overlay-copy"),
    overlaySummary: document.getElementById("overlay-summary"),
    start: document.getElementById("start-run"),
    difficulty: document.getElementById("difficulty-select"),
    scoreForm: document.getElementById("score-form"),
    callsign: document.getElementById("score-callsign"),
    scoreError: document.getElementById("score-error"),
    pause: document.getElementById("pause-run"),
    restart: document.getElementById("restart-run"),
    sound: document.getElementById("sound-toggle"),
    toast: document.getElementById("arena-toast"),
    pauseChip: document.getElementById("pause-chip"),
    announcer: document.getElementById("game-announcer"),
    score: document.getElementById("score-value"),
    wave: document.getElementById("wave-value"),
    hull: document.getElementById("hull-value"),
    clock: document.getElementById("clock-value"),
    combo: document.getElementById("combo-value"),
    reticle: document.querySelector(".arena-reticle")
  };

  const difficultySettings = {
    cadet: { lives: 4, enemySpeed: .86, fireRate: .35, label: "学员" },
    pilot: { lives: 3, enemySpeed: 1, fireRate: .47, label: "标准" },
    ace: { lives: 2, enemySpeed: 1.2, fireRate: .62, label: "王牌" }
  };
  const storage = {
    get(key, fallback) {
      try {
        const value = localStorage.getItem(key);
        return value === null ? fallback : JSON.parse(value);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing can disable local storage. */ }
    }
  };

  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let lastFrame = 0;
  let fireHeld = false;
  let pointerActive = false;
  let soundOn = true;
  let audioContext = null;
  let musicBus = null;
  let musicScheduler = 0;
  let musicStep = 0;
  let musicNextTime = 0;
  let lastShotSoundAt = -Infinity;
  let toastTimer = 0;
  let stars = [];
  const keys = new Set();
  const run = {
    mode: "ready",
    score: 0,
    wave: 1,
    elapsed: 0,
    waveElapsed: 0,
    kills: 0,
    combo: 0,
    comboClock: 0,
    spawnClock: .65,
    shake: 0,
    difficulty: "pilot",
    enemies: [],
    shots: [],
    hostileShots: [],
    particles: [],
    pickups: [],
    player: null,
    bossWave: 0
  };

  function makePlayer(lives) {
    return { x: width * .5, y: height * .55, vx: 0, vy: 0, hp: lives, maxHp: lives, invuln: 0, fireClock: 0, dashClock: 0, dashTime: 0, aim: -Math.PI / 2, pointerTarget: null, lastDx: 0, lastDy: -1, overdrive: 0 };
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    stars = Array.from({ length: Math.max(70, Math.round(width * height / 5000)) }, () => ({ x: Math.random() * width, y: Math.random() * height, r: Math.random() * 1.3 + .2, phase: Math.random() * Math.PI * 2, speed: .5 + Math.random() * 1.3 }));
    if (run.player) {
      run.player.x = Math.max(18, Math.min(width - 18, run.player.x));
      run.player.y = Math.max(18, Math.min(height - 18, run.player.y));
    }
  }
  new ResizeObserver(resizeCanvas).observe(canvas);
  window.addEventListener("orientationchange", resizeCanvas);
  resizeCanvas();

  function getAudioContext() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioContext) audioContext = new AudioCtor();
    return audioContext;
  }

  function resumeAudio() {
    try {
      const context = getAudioContext();
      if (!context) return Promise.resolve(null);
      if (context.state === "running") return Promise.resolve(context);
      return context.resume().then(() => context).catch(() => null);
    } catch { return Promise.resolve(null); }
  }

  function scheduleTone(context, frequency, duration, type, volume, endFrequency) {
    if (context.state !== "running") return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, endFrequency), context.currentTime + duration);
      gain.gain.setValueAtTime(volume, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(.0001, context.currentTime + duration);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + duration + .01);
    } catch { /* Audio is optional; the game remains playable without it. */ }
  }

  function playTone(frequency, duration = .075, type = "sine", volume = .035, endFrequency = frequency) {
    if (!soundOn) return;
    resumeAudio().then((context) => {
      if (context && soundOn) scheduleTone(context, frequency, duration, type, volume, endFrequency);
    });
  }

  function scheduleSweep(context, destination, frequency, endFrequency, time, duration, volume, type, pan = 0) {
    if (!context || context.state !== "running") return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, time);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, endFrequency), time + duration);
      gain.gain.setValueAtTime(.0001, time);
      gain.gain.linearRampToValueAtTime(volume, time + Math.min(.012, duration * .22));
      gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
      oscillator.connect(gain);
      if (pan && context.createStereoPanner) {
        const panner = context.createStereoPanner();
        panner.pan.setValueAtTime(pan, time);
        gain.connect(panner).connect(destination);
      } else {
        gain.connect(destination);
      }
      oscillator.start(time);
      oscillator.stop(time + duration + .02);
    } catch { /* Audio is optional; the game remains playable without it. */ }
  }

  function playShotSound(mode) {
    const context = audioContext;
    if (!soundOn || !context || context.state !== "running") return;
    const overdrive = mode === "overdrive";
    const now = context.currentTime;
    if (overdrive && now - lastShotSoundAt < .095) return;
    lastShotSoundAt = now;

    if (overdrive) {
      // The three-way overdrive shot gets a wider, brighter double pulse.
      scheduleSweep(context, context.destination, 920, 430, now, .075, .012, "sawtooth", -.38);
      scheduleSweep(context, context.destination, 1180, 590, now + .008, .068, .009, "triangle", .38);
      scheduleSweep(context, context.destination, 460, 210, now, .085, .008, "sine");
    } else {
      // A single pulse shot stays short and centered so it remains distinct from hits.
      scheduleSweep(context, context.destination, 760, 300, now, .075, .026, "triangle");
      scheduleSweep(context, context.destination, 390, 190, now, .055, .009, "sine");
    }
  }

  const musicChords = [
    { bass: 45, pad: [57, 60, 64, 67], melody: [76, 79, 81, 79, 76, 72, 74, 76] },
    { bass: 41, pad: [53, 57, 60, 64], melody: [72, 76, 77, 76, 72, 69, 71, 72] },
    { bass: 36, pad: [48, 55, 60, 62], melody: [76, 79, 84, 79, 76, 72, 74, 76] },
    { bass: 43, pad: [55, 57, 62, 67], melody: [74, 79, 81, 79, 74, 71, 69, 71] },
    { bass: 38, pad: [50, 53, 57, 60], melody: [69, 74, 77, 74, 69, 65, 67, 69] },
    { bass: 48, pad: [52, 57, 60, 64], melody: [72, 76, 81, 79, 76, 72, 74, 76] },
    { bass: 41, pad: [53, 57, 60, 64], melody: [69, 72, 76, 81, 76, 72, 74, 76] },
    { bass: 40, pad: [52, 56, 59, 62], melody: [76, 80, 83, 80, 76, 71, 74, 76] }
  ];
  let musicIntensity = .12;
  let musicTempo = 96;
  let musicNoiseBuffer = null;
  const midiFrequency = (note) => 440 * Math.pow(2, (note - 69) / 12);

  function scheduleMusicNote(context, destination, note, time, duration, volume, type, sustained = false) {
    if (!context || context.state !== "running") return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(midiFrequency(note), time);
      gain.gain.setValueAtTime(.0001, time);
      gain.gain.linearRampToValueAtTime(volume, time + Math.min(sustained ? .12 : .014, duration * .25));
      if (sustained) gain.gain.setValueAtTime(volume * .72, time + duration * .68);
      gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
      oscillator.connect(gain).connect(destination);
      oscillator.start(time);
      oscillator.stop(time + duration + .025);
    } catch { /* Audio is optional; the game remains playable without it. */ }
  }

  function getMusicNoiseBuffer(context) {
    if (musicNoiseBuffer) return musicNoiseBuffer;
    const length = Math.max(1, Math.floor(context.sampleRate * .24));
    musicNoiseBuffer = context.createBuffer(1, length, context.sampleRate);
    const channel = musicNoiseBuffer.getChannelData(0);
    for (let i = 0; i < channel.length; i += 1) channel[i] = Math.random() * 2 - 1;
    return musicNoiseBuffer;
  }

  function scheduleMusicNoise(context, destination, time, duration, volume, filterType, cutoff) {
    if (!context || context.state !== "running") return;
    try {
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      source.buffer = getMusicNoiseBuffer(context);
      filter.type = filterType;
      filter.frequency.setValueAtTime(cutoff, time);
      gain.gain.setValueAtTime(volume, time);
      gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
      source.connect(filter).connect(gain).connect(destination);
      source.start(time, Math.random() * .12, duration);
      source.stop(time + duration + .01);
    } catch { /* Audio is optional; the game remains playable without it. */ }
  }

  function scheduleMusicKick(context, time, volume) {
    if (!context || context.state !== "running") return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(128, time);
      oscillator.frequency.exponentialRampToValueAtTime(43, time + .17);
      gain.gain.setValueAtTime(volume, time);
      gain.gain.exponentialRampToValueAtTime(.0001, time + .19);
      oscillator.connect(gain).connect(musicBus);
      oscillator.start(time);
      oscillator.stop(time + .21);
    } catch { /* Audio is optional; the game remains playable without it. */ }
  }

  function getMusicIntensity() {
    if (run.enemies.some((enemy) => enemy.type === "boss")) return 1;
    const waveLayer = run.wave >= 6 ? .68 : run.wave >= 3 ? .42 : .12;
    const densityLayer = Math.min(.2, run.enemies.length * .025);
    const dangerLayer = run.player && run.player.hp <= 1 ? .12 : 0;
    return Math.min(.95, waveLayer + densityLayer + dangerLayer);
  }

  function scheduleMusicStep(context, time, step) {
    if (!musicBus) return;
    const bar = Math.floor(step / 8) % musicChords.length;
    const beat = step % 8;
    const chord = musicChords[bar];
    const stepLength = 30 / musicTempo;
    const chorus = bar >= 4;
    const melodyVolume = (chorus ? .010 : .007) + musicIntensity * .008;

    if (beat === 0) {
      scheduleMusicNote(context, musicBus, chord.bass, time, .44, .016 + musicIntensity * .008, "sine");
      for (const note of chord.pad) {
        scheduleMusicNote(context, musicBus, note, time, stepLength * 7.15, .0038 + musicIntensity * .002, "sine", true);
      }
    } else if (beat === 4) {
      scheduleMusicNote(context, musicBus, chord.bass, time, .34, .012 + musicIntensity * .006, "sine");
    }

    const note = chord.melody[beat];
    scheduleMusicNote(context, musicBus, note, time, chorus ? .24 : .18, melodyVolume, "triangle");
    if (chorus && (beat === 0 || beat === 4)) {
      scheduleMusicNote(context, musicBus, note + 12, time, .16, .004 + musicIntensity * .004, "sine");
    }

    // A restrained verse beat opens into a fuller chorus; high threat adds a denser pulse.
    if (beat === 0 || beat === 4) scheduleMusicKick(context, time, (chorus ? .035 : .018) + musicIntensity * .045);
    if ((chorus || musicIntensity > .45) && (beat === 2 || beat === 6)) {
      scheduleMusicNoise(context, musicBus, time, .12, .006 + musicIntensity * .018, "bandpass", 1900);
    }
    if (chorus || musicIntensity > .55) {
      scheduleMusicNoise(context, musicBus, time, .035, .0025 + musicIntensity * .004, "highpass", 6800);
    }
  }

  function scheduleMusicAhead() {
    const context = audioContext;
    if (!musicScheduler || !musicBus || !soundOn || run.mode !== "running" || !context || context.state !== "running") return;
    const targetIntensity = getMusicIntensity();
    musicIntensity += (targetIntensity - musicIntensity) * .12;
    const targetTempo = 94 + musicIntensity * 42;
    musicTempo += (targetTempo - musicTempo) * .18;
    const stepLength = 30 / musicTempo;
    const now = context.currentTime;
    if (musicNextTime < now - .08) {
      const skipped = Math.floor((now - musicNextTime) / stepLength) + 1;
      musicNextTime += skipped * stepLength;
      musicStep = (musicStep + skipped) % 64;
    }
    while (musicNextTime < now + .14) {
      scheduleMusicStep(context, musicNextTime, musicStep);
      musicNextTime += stepLength;
      musicStep = (musicStep + 1) % 64;
    }
  }

  function startBackgroundMusic() {
    const context = audioContext;
    if (!soundOn || run.mode !== "running" || musicScheduler || !context || context.state !== "running") return;
    musicBus = context.createGain();
    musicBus.gain.setValueAtTime(.0001, context.currentTime);
    musicBus.gain.linearRampToValueAtTime(.72, context.currentTime + 1.1);
    musicBus.connect(context.destination);
    musicStep = 0;
    musicIntensity = getMusicIntensity();
    musicTempo = 94 + musicIntensity * 42;
    musicNextTime = context.currentTime + .04;
    musicScheduler = window.setInterval(scheduleMusicAhead, 70);
    scheduleMusicAhead();
  }

  function stopBackgroundMusic() {
    if (musicScheduler) window.clearInterval(musicScheduler);
    musicScheduler = 0;
    musicNextTime = 0;
    if (!musicBus) return;
    const oldBus = musicBus;
    musicBus = null;
    if (audioContext && audioContext.state === "running") {
      const now = audioContext.currentTime;
      oldBus.gain.cancelScheduledValues(now);
      oldBus.gain.setValueAtTime(Math.max(.0001, oldBus.gain.value), now);
      oldBus.gain.linearRampToValueAtTime(.0001, now + .24);
    }
    window.setTimeout(() => oldBus.disconnect(), 350);
  }

  function announce(message) {
    el.announcer.textContent = message;
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.toast.classList.remove("is-visible"), 1500);
  }

  function updateHud() {
    const player = run.player;
    el.score.textContent = String(Math.floor(run.score)).padStart(6, "0");
    el.wave.textContent = String(run.wave).padStart(2, "0");
    el.hull.textContent = player ? `${"◆ ".repeat(Math.max(0, player.hp)).trim()}${player.hp ? "" : "—"}` : "◆ ◆ ◆";
    el.hull.setAttribute("aria-label", `${player ? player.hp : difficultySettings[run.difficulty].lives} 点装甲`);
    el.hull.classList.toggle("is-critical", player && player.hp <= 1);
    const seconds = Math.floor(run.elapsed);
    el.clock.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    el.combo.textContent = run.combo > 1 && run.comboClock > 0 ? `×${Math.min(5, 1 + Math.floor(run.combo / 4))}` : "—";
  }

  function resetRun() {
    stopBackgroundMusic();
    run.mode = "ready";
    run.score = 0;
    run.wave = 1;
    run.elapsed = 0;
    run.waveElapsed = 0;
    run.kills = 0;
    run.combo = 0;
    run.comboClock = 0;
    run.spawnClock = .65;
    run.shake = 0;
    run.enemies = [];
    run.shots = [];
    run.hostileShots = [];
    run.particles = [];
    run.pickups = [];
    run.bossWave = 0;
    const saved = storage.get("orbit-watch-settings", { difficulty: "pilot", sound: true });
    run.difficulty = difficultySettings[saved.difficulty] ? saved.difficulty : "pilot";
    soundOn = saved.sound !== false;
    el.difficulty.value = run.difficulty;
    syncSoundButton();
    run.player = makePlayer(difficultySettings[run.difficulty].lives);
    fireHeld = false;
    pointerActive = false;
    keys.clear();
    el.pause.disabled = true;
    el.pause.innerHTML = '<span aria-hidden="true">Ⅱ</span> 暂停';
    el.pauseChip.hidden = true;
    el.overlay.hidden = false;
    el.overlayKicker.textContent = "SECTOR 09-A · MISSION READY";
    el.overlayTitle.innerHTML = "准备好，<em>舰长？</em>";
    el.overlayCopy.textContent = "击落敌机、收集青色星核。用方向键或 WASD 移动，按住空格开火，Shift 冲刺。";
    el.overlaySummary.hidden = true;
    el.overlaySummary.replaceChildren();
    el.start.hidden = false;
    el.start.textContent = "开始航行 ↗";
    el.scoreForm.hidden = true;
    el.scoreError.textContent = "";
    updateHud();
  }

  function startRun() {
    run.difficulty = difficultySettings[el.difficulty.value] ? el.difficulty.value : "pilot";
    storage.set("orbit-watch-settings", { difficulty: run.difficulty, sound: soundOn });
    run.player = makePlayer(difficultySettings[run.difficulty].lives);
    run.mode = "running";
    run.score = 0;
    run.wave = 1;
    run.elapsed = 0;
    run.waveElapsed = 0;
    run.kills = 0;
    run.combo = 0;
    run.comboClock = 0;
    run.spawnClock = .35;
    run.enemies = [];
    run.shots = [];
    run.hostileShots = [];
    run.particles = [];
    run.pickups = [];
    run.bossWave = 0;
    el.overlay.hidden = true;
    el.pause.disabled = false;
    el.pauseChip.hidden = true;
    canvas.focus({ preventScroll: true });
    announce(`第 ${run.wave} 航段开始。`);
    showToast("航行开始");
    updateHud();
  }

  function pauseRun() {
    if (run.mode === "running") {
      run.mode = "paused";
      stopBackgroundMusic();
      el.pause.innerHTML = '<span aria-hidden="true">▶</span> 继续';
      el.pauseChip.hidden = false;
      announce("航次已暂停。按 P 或点击继续恢复。");
    } else if (run.mode === "paused") {
      run.mode = "running";
      resumeAudio().then((context) => {
        if (context && soundOn && run.mode === "running") startBackgroundMusic();
      });
      el.pause.innerHTML = '<span aria-hidden="true">Ⅱ</span> 暂停';
      el.pauseChip.hidden = true;
      announce("航次继续。");
    }
  }

  function endRun() {
    if (run.mode !== "running") return;
    run.mode = "over";
    stopBackgroundMusic();
    fireHeld = false;
    el.pause.disabled = true;
    el.pauseChip.hidden = true;
    el.overlay.hidden = false;
    el.overlayKicker.textContent = "END OF SORTIE · LOCAL DEBRIEF";
    el.overlayTitle.innerHTML = "航次结束，<em>舰长。</em>";
    el.overlayCopy.textContent = "装甲已经耗尽。把这趟航行保存到本机档案，或者直接重新起飞。";
    el.overlaySummary.innerHTML = `<div><span>回收总分</span><strong>${Math.floor(run.score).toLocaleString("zh-CN")}</strong></div><div><span>抵达航段</span><strong>${String(run.wave).padStart(2, "0")}</strong></div><div><span>连续击落</span><strong>${run.kills}</strong></div>`;
    el.overlaySummary.hidden = false;
    el.start.hidden = true;
    el.scoreForm.hidden = false;
    el.scoreError.textContent = "";
    el.callsign.removeAttribute("aria-invalid");
    el.callsign.value = storage.get("orbit-watch-last-callsign", "") || "";
    const stats = storage.get("orbit-watch-stats", { runs: 0 });
    storage.set("orbit-watch-stats", { runs: Math.max(0, Number(stats.runs) || 0) + 1 });
    updateHud();
    announce(`航次结束。得分 ${Math.floor(run.score)}，抵达第 ${run.wave} 航段。`);
    playTone(290, .32, "sawtooth", .06, 75);
    window.setTimeout(() => el.callsign.focus({ preventScroll: true }), 50);
  }

  function saveScore(event) {
    event.preventDefault();
    const name = el.callsign.value.trim();
    const nameLength = Array.from(name).length;
    if (nameLength < 2 || nameLength > 12) {
      el.scoreError.textContent = "呼号请填写 2 到 12 个字符。";
      el.callsign.setAttribute("aria-invalid", "true");
      el.callsign.focus();
      return;
    }
    el.callsign.removeAttribute("aria-invalid");
    el.scoreError.textContent = "";
    storage.set("orbit-watch-last-callsign", name);
    const records = storage.get("orbit-watch-scores", []);
    const safeRecords = Array.isArray(records) ? records.filter((record) => record && Number.isFinite(Number(record.score))) : [];
    safeRecords.push({ name, score: Math.floor(run.score), wave: run.wave, time: Math.floor(run.elapsed), date: new Date().toISOString(), difficulty: run.difficulty });
    safeRecords.sort((a, b) => Number(b.score) - Number(a.score) || new Date(a.date) - new Date(b.date));
    storage.set("orbit-watch-scores", safeRecords.slice(0, 30));
    el.scoreForm.hidden = true;
    el.overlayKicker.textContent = "RECORD ARCHIVED · LOCAL STORAGE";
    el.overlayTitle.innerHTML = "档案已保存，<em>呼号已登记。</em>";
    el.overlayCopy.textContent = "战绩已写入当前浏览器。可以打开舰长档案查看排行，或马上开始下一趟航行。";
    el.start.hidden = false;
    el.start.textContent = "再来一趟 ↗";
    announce("战绩已保存到本机档案。");
  }

  function getPointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(width, event.clientX - rect.left)), y: Math.max(0, Math.min(height, event.clientY - rect.top)) };
  }

  function toggleDash() {
    const player = run.player;
    if (run.mode !== "running" || !player || player.dashClock > 0) return;
    let dx = player.lastDx;
    let dy = player.lastDy;
    if (Math.abs(dx) + Math.abs(dy) < .1) { dx = Math.cos(player.aim); dy = Math.sin(player.aim); }
    const mag = Math.hypot(dx, dy) || 1;
    dx /= mag;
    dy /= mag;
    player.vx = dx * 790;
    player.vy = dy * 790;
    player.dashTime = .17;
    player.dashClock = 2.7;
    player.invuln = Math.max(player.invuln, .2);
    run.shake = Math.max(run.shake, 2.5);
    playTone(420, .16, "triangle", .045, 900);
  }

  window.addEventListener("keydown", (event) => {
    const inForm = event.target instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(event.target.tagName) && event.target !== el.start;
    if (inForm && event.target !== canvas) return;
    if (soundOn) resumeAudio();
    const key = event.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) event.preventDefault();
    if (key === "p" || key === "escape") { if (!event.repeat) pauseRun(); return; }
    if (key === "r" && (run.mode === "over" || run.mode === "ready")) { resetRun(); return; }
    if (key === "shift" && !event.repeat) toggleDash();
    keys.add(key);
    if (key === " ") fireHeld = true;
  });
  window.addEventListener("keyup", (event) => {
    const key = event.key.toLowerCase();
    keys.delete(key);
    if (key === " ") fireHeld = false;
  });
  window.addEventListener("blur", () => {
    keys.clear();
    fireHeld = false;
    pointerActive = false;
    if (run.mode === "running") pauseRun();
  });
  canvas.addEventListener("pointermove", (event) => {
    const point = getPointerPosition(event);
    el.reticle.style.left = `${point.x}px`;
    el.reticle.style.top = `${point.y}px`;
    if (run.player) run.player.pointerTarget = point;
    if (event.pointerType === "mouse") el.wrap.classList.add("is-pointer");
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (run.mode !== "running") return;
    if (soundOn) resumeAudio();
    event.preventDefault();
    pointerActive = true;
    const point = getPointerPosition(event);
    if (run.player) run.player.pointerTarget = point;
    fireHeld = true;
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
  });
  const releasePointer = () => { pointerActive = false; fireHeld = keys.has(" "); };
  canvas.addEventListener("pointerup", releasePointer);
  canvas.addEventListener("pointercancel", releasePointer);
  canvas.addEventListener("pointerleave", (event) => { if (event.pointerType === "mouse") el.wrap.classList.remove("is-pointer"); });

  function addParticles(x, y, color, count = 8, force = 120) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = force * (.25 + Math.random() * .75);
      run.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: .28 + Math.random() * .5, maxLife: .7, size: 1 + Math.random() * 2.6, color });
    }
  }

  function spawnEnemy(forcedType = "") {
    if (run.enemies.length >= 42) return;
    const edge = Math.floor(Math.random() * 4);
    const margin = 30;
    let x = edge === 0 ? -margin : edge === 1 ? width + margin : Math.random() * width;
    let y = edge === 2 ? -margin : edge === 3 ? height + margin : Math.random() * height;
    const roll = Math.random();
    const type = forcedType || (run.wave > 2 && roll < .24 ? "gunner" : run.wave > 1 && roll < .52 ? "heavy" : "scout");
    const definition = type === "gunner" ? { r: 15, hp: 2, speed: 66, value: 180, color: "#ff9c73", fire: 1.1 } : type === "heavy" ? { r: 19, hp: 4, speed: 42, value: 260, color: "#bd91ff", fire: 0 } : { r: 11, hp: 1, speed: 98, value: 100, color: "#73ddff", fire: 0 };
    const speedFactor = difficultySettings[run.difficulty].enemySpeed * (1 + (run.wave - 1) * .045);
    run.enemies.push({ x, y, vx: 0, vy: 0, r: definition.r, hp: definition.hp + Math.floor((run.wave - 1) / 5), maxHp: definition.hp + Math.floor((run.wave - 1) / 5), speed: definition.speed * speedFactor, value: definition.value, color: definition.color, type, fireClock: .6 + Math.random() * .8, phase: Math.random() * Math.PI * 2, hit: 0 });
  }

  function spawnBoss() {
    if (run.enemies.some((enemy) => enemy.type === "boss")) return;
    const bossHp = 24 + Math.floor(run.wave / 3) * 4;
    run.enemies.push({ x: width * .5, y: -52, vx: 0, vy: 0, r: 34, hp: bossHp, maxHp: bossHp, speed: 26, value: 1500, color: "#fb6fbb", type: "boss", fireClock: 1.5, phase: 0, hit: 0 });
    run.bossWave = run.wave;
    showToast("守门核心现身");
    announce(`第 ${run.wave} 航段守门核心现身。`);
    playTone(170, .42, "sawtooth", .06, 65);
  }

  function nearestEnemy(x, y) {
    let target = null;
    let best = Infinity;
    for (const enemy of run.enemies) {
      const dist = (enemy.x - x) ** 2 + (enemy.y - y) ** 2;
      if (dist < best) { best = dist; target = enemy; }
    }
    return target;
  }

  function fireShot(player) {
    const target = nearestEnemy(player.x, player.y);
    let angle = target ? Math.atan2(target.y - player.y, target.x - player.x) : player.aim;
    player.aim = angle;
    const speed = 610;
    const spread = player.overdrive > 0 ? [-.09, 0, .09] : [0];
    for (const offset of spread) {
      const a = angle + offset;
      run.shots.push({ x: player.x + Math.cos(a) * 15, y: player.y + Math.sin(a) * 15, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: 1.2, damage: 1 });
    }
    player.fireClock = player.overdrive > 0 ? .075 : difficultySettings[run.difficulty].fireRate;
    playShotSound(player.overdrive > 0 ? "overdrive" : "pulse");
  }

  function fireEnemyShot(enemy, angle, speed = 185) {
    run.hostileShots.push({ x: enemy.x, y: enemy.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: 4, life: 4 });
  }

  function destroyEnemy(enemy) {
    const index = run.enemies.indexOf(enemy);
    if (index < 0) return;
    run.enemies.splice(index, 1);
    run.kills += 1;
    run.combo = run.comboClock > 0 ? run.combo + 1 : 1;
    run.comboClock = 2.4;
    const multiplier = Math.min(5, 1 + Math.floor((run.combo - 1) / 4));
    run.score += enemy.value * multiplier;
    addParticles(enemy.x, enemy.y, enemy.color, enemy.type === "boss" ? 34 : 11, enemy.type === "boss" ? 235 : 155);
    playTone(enemy.type === "boss" ? 210 : 350, enemy.type === "boss" ? .38 : .12, "sawtooth", enemy.type === "boss" ? .06 : .025, enemy.type === "boss" ? 950 : 90);
    if (enemy.type === "boss") {
      run.score += 900;
      showToast("核心已击破 · +900");
      run.shake = 8;
      announce("守门核心击破，额外奖励 900 分。");
    } else if (Math.random() < .46) {
      const roll = Math.random();
      run.pickups.push({ x: enemy.x, y: enemy.y, r: 8, type: roll < .18 ? "repair" : roll < .38 ? "overdrive" : "shard", life: 8, phase: Math.random() * Math.PI * 2 });
    }
  }

  function collectPickup(pickup) {
    const index = run.pickups.indexOf(pickup);
    if (index < 0) return;
    run.pickups.splice(index, 1);
    if (pickup.type === "repair") {
      if (run.player.hp < run.player.maxHp) { run.player.hp += 1; showToast("装甲修复 +1"); }
      else { run.score += 250; showToast("满装甲 · +250"); }
      addParticles(pickup.x, pickup.y, "#8df0c0", 12, 110);
      playTone(490, .19, "sine", .04, 830);
    } else if (pickup.type === "overdrive") {
      run.player.overdrive = 7;
      run.score += 150;
      showToast("脉冲过载 · 7 秒");
      addParticles(pickup.x, pickup.y, "#ffc979", 12, 110);
      playTone(330, .22, "triangle", .04, 990);
    } else {
      run.score += 75;
      addParticles(pickup.x, pickup.y, "#72e8ff", 7, 90);
      playTone(760, .08, "sine", .026, 1100);
    }
  }

  function damagePlayer() {
    const player = run.player;
    if (player.invuln > 0 || run.mode !== "running") return;
    player.hp -= 1;
    player.invuln = 1.05;
    run.combo = 0;
    run.comboClock = 0;
    run.shake = 7;
    addParticles(player.x, player.y, "#ff789c", 16, 180);
    playTone(165, .2, "square", .045, 60);
    if (player.hp <= 0) endRun();
  }

  function update(dt) {
    if (run.mode !== "running") return;
    const player = run.player;
    run.elapsed += dt;
    run.waveElapsed += dt;
    run.shake = Math.max(0, run.shake - dt * 18);
    if (run.comboClock > 0) run.comboClock -= dt;
    if (run.comboClock <= 0) run.combo = 0;
    player.invuln = Math.max(0, player.invuln - dt);
    player.dashClock = Math.max(0, player.dashClock - dt);
    player.dashTime = Math.max(0, player.dashTime - dt);
    player.overdrive = Math.max(0, player.overdrive - dt);
    player.fireClock -= dt;

    const left = keys.has("a") || keys.has("arrowleft");
    const right = keys.has("d") || keys.has("arrowright");
    const up = keys.has("w") || keys.has("arrowup");
    const down = keys.has("s") || keys.has("arrowdown");
    let dx = Number(right) - Number(left);
    let dy = Number(down) - Number(up);
    const keyboardMoving = dx !== 0 || dy !== 0;
    if (keyboardMoving) {
      const length = Math.hypot(dx, dy) || 1;
      dx /= length;
      dy /= length;
      player.lastDx = dx;
      player.lastDy = dy;
      player.pointerTarget = null;
      const speed = player.dashTime > 0 ? 820 : 265;
      player.vx = dx * speed;
      player.vy = dy * speed;
    } else if (player.pointerTarget) {
      const tx = player.pointerTarget.x - player.x;
      const ty = player.pointerTarget.y - player.y;
      const distance = Math.hypot(tx, ty);
      if (distance > 4) {
        dx = tx / distance;
        dy = ty / distance;
        player.lastDx = dx;
        player.lastDy = dy;
        const speed = player.dashTime > 0 ? 820 : Math.min(550, distance * 4.4 + 75);
        player.vx = dx * speed;
        player.vy = dy * speed;
      } else { player.vx *= .65; player.vy *= .65; }
    } else { player.vx *= Math.pow(.001, dt); player.vy *= Math.pow(.001, dt); }
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    player.x = Math.max(player.r || 14, Math.min(width - 14, player.x));
    player.y = Math.max(16, Math.min(height - 16, player.y));

    const target = nearestEnemy(player.x, player.y);
    if (target) player.aim = Math.atan2(target.y - player.y, target.x - player.x);
    if (fireHeld && player.fireClock <= 0) fireShot(player);

    run.spawnClock -= dt;
    if (run.spawnClock <= 0) {
      spawnEnemy();
      run.spawnClock = Math.max(.28, (1.08 - run.wave * .035) * (0.82 + Math.random() * .48));
    }
    const nextWaveAt = 23 + run.wave * 3;
    if (run.waveElapsed >= nextWaveAt) {
      run.wave += 1;
      run.waveElapsed = 0;
      showToast(`第 ${String(run.wave).padStart(2, "0")} 航段`);
      announce(`进入第 ${run.wave} 航段，敌潮速度提升。`);
      if (run.wave % 3 === 0) spawnBoss();
    }

    for (let i = run.shots.length - 1; i >= 0; i -= 1) {
      const shot = run.shots[i];
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.life -= dt;
      let hit = false;
      for (const enemy of run.enemies) {
        if (Math.hypot(shot.x - enemy.x, shot.y - enemy.y) < enemy.r + 4) {
          enemy.hp -= shot.damage;
          enemy.hit = .1;
          addParticles(shot.x, shot.y, enemy.color, 2, 70);
          hit = true;
          if (enemy.hp <= 0) destroyEnemy(enemy);
          break;
        }
      }
      if (hit || shot.life <= 0 || shot.x < -20 || shot.y < -20 || shot.x > width + 20 || shot.y > height + 20) run.shots.splice(i, 1);
    }

    for (let i = run.enemies.length - 1; i >= 0; i -= 1) {
      const enemy = run.enemies[i];
      enemy.hit = Math.max(0, enemy.hit - dt);
      enemy.phase += dt * 1.5;
      const angle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
      const distance = Math.hypot(player.x - enemy.x, player.y - enemy.y);
      if (enemy.type === "gunner" && distance < 330) {
        const desired = Math.max(0, distance - 300);
        enemy.vx = Math.cos(angle) * desired * 1.8;
        enemy.vy = Math.sin(angle) * desired * 1.8;
        enemy.fireClock -= dt;
        if (enemy.fireClock <= 0) { fireEnemyShot(enemy, angle, 190 + run.wave * 4); enemy.fireClock = 1.35; }
      } else if (enemy.type === "boss") {
        const targetX = width * .5 + Math.sin(enemy.phase * .55) * width * .24;
        const targetY = Math.min(height * .25, 95) + Math.sin(enemy.phase * .9) * 18;
        const toward = Math.atan2(targetY - enemy.y, targetX - enemy.x);
        enemy.vx = Math.cos(toward) * enemy.speed;
        enemy.vy = Math.sin(toward) * enemy.speed;
        enemy.fireClock -= dt;
        if (enemy.fireClock <= 0) {
          for (let spoke = 0; spoke < 10; spoke += 1) fireEnemyShot(enemy, enemy.phase + spoke * Math.PI / 5, 135 + run.wave * 3);
          fireEnemyShot(enemy, angle, 205);
          enemy.fireClock = 1.25;
        }
      } else {
        enemy.vx = Math.cos(angle) * enemy.speed;
        enemy.vy = Math.sin(angle) * enemy.speed;
      }
      enemy.x += enemy.vx * dt;
      enemy.y += enemy.vy * dt;
      if (distance < playerR() + enemy.r - 2) {
        if (enemy.type !== "boss") {
          run.enemies.splice(i, 1);
          addParticles(enemy.x, enemy.y, enemy.color, 8, 130);
        }
        damagePlayer();
      }
    }

    for (let i = run.hostileShots.length - 1; i >= 0; i -= 1) {
      const shot = run.hostileShots[i];
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.life -= dt;
      if (Math.hypot(shot.x - player.x, shot.y - player.y) < shot.r + 10) {
        run.hostileShots.splice(i, 1);
        damagePlayer();
      } else if (shot.life <= 0 || shot.x < -20 || shot.y < -20 || shot.x > width + 20 || shot.y > height + 20) run.hostileShots.splice(i, 1);
    }

    for (let i = run.pickups.length - 1; i >= 0; i -= 1) {
      const pickup = run.pickups[i];
      pickup.life -= dt;
      pickup.phase += dt * 3;
      const distance = Math.hypot(pickup.x - player.x, pickup.y - player.y);
      if (distance < playerR() + pickup.r + 3) collectPickup(pickup);
      else if (pickup.life <= 0) run.pickups.splice(i, 1);
    }
    for (let i = run.particles.length - 1; i >= 0; i -= 1) {
      const particle = run.particles[i];
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.pow(.09, dt);
      particle.vy *= Math.pow(.09, dt);
      particle.life -= dt;
      if (particle.life <= 0) run.particles.splice(i, 1);
    }
    updateHud();
  }

  function playerR() { return 12; }

  function drawBackground(time) {
    ctx.fillStyle = "#080d1a";
    ctx.fillRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(width * .62, height * .43, 0, width * .62, height * .43, Math.max(width, height) * .62);
    glow.addColorStop(0, "rgba(37, 65, 112, .23)");
    glow.addColorStop(.52, "rgba(21, 35, 67, .13)");
    glow.addColorStop(1, "rgba(6, 10, 22, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    for (const star of stars) {
      const twinkle = .25 + (Math.sin(time * .001 * star.speed + star.phase) + 1) * .3;
      ctx.globalAlpha = twinkle;
      ctx.fillStyle = star.r > 1.1 ? "#bdeeff" : "#879fc5";
      ctx.fillRect(star.x, star.y, star.r, star.r);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(126, 174, 237, .045)";
    ctx.lineWidth = 1;
    const grid = 72;
    const offset = (run.elapsed * 5) % grid;
    for (let x = offset; x < width; x += grid) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
    for (let y = offset; y < height; y += grid) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
  }

  function drawPlayer(player) {
    if (!player) return;
    if (player.invuln > 0 && Math.floor(player.invuln * 16) % 2 === 0) return;
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(player.aim + Math.PI / 2);
    if (player.dashTime > 0) {
      ctx.beginPath(); ctx.ellipse(0, 2, 19, 24, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(114, 232, 255, .16)"; ctx.fill();
      ctx.strokeStyle = "rgba(114, 232, 255, .7)"; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.lineTo(11, 11);
    ctx.lineTo(0, 7);
    ctx.lineTo(-11, 11);
    ctx.closePath();
    ctx.fillStyle = player.overdrive > 0 ? "#ffe0a1" : "#a7edff";
    ctx.shadowBlur = 18;
    ctx.shadowColor = player.overdrive > 0 ? "#ffc979" : "#72e8ff";
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(3, 4); ctx.lineTo(0, 2); ctx.lineTo(-3, 4); ctx.closePath(); ctx.fillStyle = "#3467a9"; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-4, 11); ctx.lineTo(0, 17 + Math.random() * 5); ctx.lineTo(4, 11); ctx.closePath(); ctx.fillStyle = "rgba(111, 202, 255, .82)"; ctx.fill();
    ctx.restore();
  }

  function drawEnemy(enemy) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.rotate(enemy.type === "boss" ? enemy.phase * .22 : Math.atan2(enemy.vy, enemy.vx) + Math.PI / 2);
    const glow = enemy.hit > 0 ? "#ffffff" : enemy.color;
    ctx.shadowBlur = enemy.type === "boss" ? 24 : 13;
    ctx.shadowColor = glow;
    ctx.fillStyle = enemy.hit > 0 ? "#ffffff" : enemy.color;
    if (enemy.type === "boss") {
      ctx.beginPath();
      for (let i = 0; i < 16; i += 1) {
        const angle = i * Math.PI / 8;
        const radius = i % 2 === 0 ? enemy.r : enemy.r * .79;
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.arc(0, 0, enemy.r * .42, 0, Math.PI * 2); ctx.fillStyle = "#391c58"; ctx.fill();
      ctx.beginPath(); ctx.arc(0, 0, enemy.r * .2, 0, Math.PI * 2); ctx.fillStyle = "#fff0f7"; ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -enemy.r);
      ctx.lineTo(enemy.r * .85, enemy.r * .68);
      ctx.lineTo(enemy.r * .33, enemy.r * .48);
      ctx.lineTo(0, enemy.r * .88);
      ctx.lineTo(-enemy.r * .33, enemy.r * .48);
      ctx.lineTo(-enemy.r * .85, enemy.r * .68);
      ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.arc(0, -2, enemy.r * .22, 0, Math.PI * 2); ctx.fillStyle = "#172033"; ctx.fill();
    }
    ctx.restore();
    if (enemy.type === "boss") {
      const barWidth = 74;
      ctx.fillStyle = "rgba(4, 6, 14, .8)"; ctx.fillRect(enemy.x - barWidth / 2, enemy.y - enemy.r - 12, barWidth, 4);
      ctx.fillStyle = "#ff87c4"; ctx.fillRect(enemy.x - barWidth / 2, enemy.y - enemy.r - 12, barWidth * Math.max(0, enemy.hp / enemy.maxHp), 4);
    }
  }

  function render(time) {
    ctx.save();
    if (run.shake > .1 && run.mode === "running") ctx.translate((Math.random() - .5) * run.shake, (Math.random() - .5) * run.shake);
    drawBackground(time);
    for (const pickup of run.pickups) {
      const pulse = 1 + Math.sin(pickup.phase) * .12;
      const color = pickup.type === "repair" ? "#8df0c0" : pickup.type === "overdrive" ? "#ffc979" : "#72e8ff";
      ctx.save(); ctx.translate(pickup.x, pickup.y); ctx.rotate(pickup.phase * .25); ctx.scale(pulse, pulse);
      ctx.shadowBlur = 15; ctx.shadowColor = color; ctx.strokeStyle = color; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(8, 0); ctx.lineTo(0, 9); ctx.lineTo(-8, 0); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = color; ctx.globalAlpha = .28; ctx.fill(); ctx.globalAlpha = 1; ctx.restore();
    }
    for (const shot of run.shots) {
      ctx.beginPath(); ctx.moveTo(shot.x, shot.y + 6); ctx.lineTo(shot.x - shot.vx * .024, shot.y - shot.vy * .024); ctx.strokeStyle = "rgba(106, 222, 255, .45)"; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(shot.x, shot.y, 2.5, 0, Math.PI * 2); ctx.fillStyle = "#d6f8ff"; ctx.shadowBlur = 10; ctx.shadowColor = "#72e8ff"; ctx.fill(); ctx.shadowBlur = 0;
    }
    for (const shot of run.hostileShots) {
      ctx.beginPath(); ctx.arc(shot.x, shot.y, shot.r, 0, Math.PI * 2); ctx.fillStyle = "#ff8eb7"; ctx.shadowBlur = 12; ctx.shadowColor = "#ff5b9a"; ctx.fill(); ctx.shadowBlur = 0;
    }
    for (const enemy of run.enemies) drawEnemy(enemy);
    for (const particle of run.particles) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    ctx.globalAlpha = 1;
    drawPlayer(run.player);
    if (run.mode === "paused") {
      ctx.fillStyle = "rgba(5, 8, 17, .28)"; ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }

  function frame(time) {
    const dt = lastFrame ? Math.min(.034, (time - lastFrame) / 1000) : 0;
    lastFrame = time;
    update(dt);
    render(time);
    requestAnimationFrame(frame);
  }

  el.start.addEventListener("click", () => {
    const audioReady = soundOn ? resumeAudio() : Promise.resolve(null);
    startRun();
    audioReady.then((context) => {
      if (context && soundOn && run.mode === "running") startBackgroundMusic();
    });
  });
  el.pause.addEventListener("click", pauseRun);
  el.restart.addEventListener("click", resetRun);
  el.scoreForm.addEventListener("submit", saveScore);
  el.difficulty.addEventListener("change", () => {
    run.difficulty = el.difficulty.value;
    storage.set("orbit-watch-settings", { difficulty: run.difficulty, sound: soundOn });
  });
  el.sound.addEventListener("click", () => {
    soundOn = !soundOn;
    syncSoundButton();
    storage.set("orbit-watch-settings", { difficulty: run.difficulty, sound: soundOn });
    if (soundOn) {
      resumeAudio().then((context) => {
        if (!context) return;
        playTone(570, .09, "sine", .035, 780);
        if (run.mode === "running") startBackgroundMusic();
      });
    } else {
      stopBackgroundMusic();
    }
  });
  function syncSoundButton() {
    el.sound.setAttribute("aria-pressed", String(soundOn));
    el.sound.setAttribute("aria-label", soundOn ? "关闭射击音效和背景音乐" : "开启射击音效和背景音乐");
    el.sound.innerHTML = soundOn ? '<span aria-hidden="true">◖</span> 声音开启' : '<span aria-hidden="true">◖</span> 声音关闭';
  }
  el.callsign.addEventListener("input", () => {
    el.scoreError.textContent = "";
    el.callsign.removeAttribute("aria-invalid");
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && run.mode === "running") pauseRun();
  });
  resetRun();
  requestAnimationFrame(frame);
})();
