function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function createNoiseBuffer(ctx) {
  const duration = 2.4;
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  let brown = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    brown = (brown + 0.03 * white) / 1.03;
    // Deep organic texture weighted away from harsh hiss
    data[i] = clamp(white * 0.38 + brown * 2.4, -1, 1);
  }

  return buffer;
}

/**
 * Generates a dark, hollow stereo impulse response for abyssal Garganta tails.
 * High frequencies decay rapidly so the space feels vast, empty, and cavernous.
 */
function createDarkReverbImpulse(ctx) {
  const duration = 1.75;
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const out = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.35) * (0.65 + 0.35 * Math.sin(t * 9 + ch));
      const white = Math.random() * 2 - 1;
      // Progressive low-pass smoothing simulating air absorption in a dark void
      const damp = 0.24 * (1 - t * 0.72);
      lp = lp + damp * (white - lp);
      out[i] = lp * env * 0.9;
    }
  }

  return impulse;
}

function createTearShaperCurve() {
  const samples = 256;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Slight asymmetric soft saturation for organic tearing grit
    curve[i] = Math.tanh(x * 2.3 + x * x * 0.35);
  }
  return curve;
}

function buildIrregularCurve(points, minVal, maxVal) {
  const arr = new Float32Array(points.length);
  for (let i = 0; i < points.length; i++) {
    arr[i] = clamp(points[i], minVal, maxVal);
  }
  return arr;
}

/**
 * Creates a reusable Web Audio API synthesizer for Bleach Garganta-inspired
 * dimensional tear audio: pre-opening pressure, irregular spatial ripping,
 * weighty impact with hollow supernatural tail, and quiet void ambience.
 */
export function createPortalAudioEngine() {
  let ctx = null;
  let compressor = null;
  let masterGain = null;
  let reverb = null;
  let reverbFilter = null;
  let reverbWetGain = null;
  let shaperCurve = null;
  let noiseBuffer = null;

  let ambientGain = null;
  let ambientNoise = null;
  let ambientBand = null;
  let ambientSub = null;
  let ambientSubGain = null;
  let ambientLfo = null;
  let ambientLfoGain = null;

  let enabled = true;
  let reducedMotion = false;
  let portalCount = 0;
  let activeVoices = 0;
  let disposed = false;

  const ensureContext = () => {
    if (disposed || typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      if (!ctx) {
        ctx = new AudioCtx();

        compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-17, ctx.currentTime);
        compressor.knee.setValueAtTime(20, ctx.currentTime);
        compressor.ratio.setValueAtTime(5.5, ctx.currentTime);
        compressor.attack.setValueAtTime(0.005, ctx.currentTime);
        compressor.release.setValueAtTime(0.26, ctx.currentTime);

        masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(enabled ? 0.84 : 0, ctx.currentTime);

        // Shared dark hollow reverb bus
        reverb = ctx.createConvolver();
        reverb.buffer = createDarkReverbImpulse(ctx);

        reverbFilter = ctx.createBiquadFilter();
        reverbFilter.type = "lowpass";
        reverbFilter.frequency.setValueAtTime(980, ctx.currentTime);
        reverbFilter.Q.setValueAtTime(0.7, ctx.currentTime);

        reverbWetGain = ctx.createGain();
        reverbWetGain.gain.setValueAtTime(0.52, ctx.currentTime);

        reverb.connect(reverbFilter);
        reverbFilter.connect(reverbWetGain);
        reverbWetGain.connect(compressor);

        compressor.connect(masterGain);
        masterGain.connect(ctx.destination);

        noiseBuffer = createNoiseBuffer(ctx);
        shaperCurve = createTearShaperCurve();
      }

      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      return ctx;
    } catch {
      return null;
    }
  };

  const syncAmbientLevel = () => {
    if (!ctx || !ambientGain || disposed) return;
    try {
      const now = ctx.currentTime;
      const shouldPlay = enabled && !reducedMotion && portalCount > 0;
      const target = shouldPlay
        ? clamp(0.022 + portalCount * 0.006, 0.022, 0.04)
        : 0;
      ambientGain.gain.cancelScheduledValues(now);
      ambientGain.gain.setTargetAtTime(target, now, shouldPlay ? 0.45 : 0.25);
    } catch {
      // Ignore scheduling errors
    }
  };

  const ensureAmbientNodes = () => {
    if (!ctx || !compressor || !noiseBuffer || ambientGain || disposed) return;
    try {
      const now = ctx.currentTime;

      ambientGain = ctx.createGain();
      ambientGain.gain.setValueAtTime(0, now);

      // Slow breathing hollow noise resonance
      ambientBand = ctx.createBiquadFilter();
      ambientBand.type = "bandpass";
      ambientBand.frequency.setValueAtTime(112, now);
      ambientBand.Q.setValueAtTime(2.6, now);

      ambientLfo = ctx.createOscillator();
      ambientLfo.type = "sine";
      ambientLfo.frequency.setValueAtTime(0.17, now);

      ambientLfoGain = ctx.createGain();
      ambientLfoGain.gain.setValueAtTime(34, now);
      ambientLfo.connect(ambientLfoGain);
      ambientLfoGain.connect(ambientBand.frequency);

      ambientNoise = ctx.createBufferSource();
      ambientNoise.buffer = noiseBuffer;
      ambientNoise.loop = true;
      ambientNoise.playbackRate.setValueAtTime(0.55, now);

      // Very quiet abyssal sub floor
      ambientSub = ctx.createOscillator();
      ambientSub.type = "sine";
      ambientSub.frequency.setValueAtTime(36.5, now);

      ambientSubGain = ctx.createGain();
      ambientSubGain.gain.setValueAtTime(0.32, now);

      ambientNoise.connect(ambientBand);
      ambientBand.connect(ambientGain);
      ambientSub.connect(ambientSubGain);
      ambientSubGain.connect(ambientGain);

      ambientGain.connect(compressor);
      if (reverb) {
        ambientGain.connect(reverb);
      }

      ambientNoise.start(now);
      ambientSub.start(now);
      ambientLfo.start(now);
    } catch {
      ambientGain = null;
    }
  };

  const unlock = () => {
    if (!enabled || disposed) return;
    ensureContext();
  };

  const setEnabled = (nextEnabled) => {
    enabled = Boolean(nextEnabled);
    if (disposed) return;

    if (enabled) {
      ensureContext();
    }
    if (ctx && masterGain) {
      try {
        const now = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(enabled ? 0.84 : 0, now, 0.04);
      } catch {
        // Ignore
      }
    }
    syncAmbientLevel();
  };

  const setReducedMotion = (flag) => {
    reducedMotion = Boolean(flag);
    syncAmbientLevel();
  };

  const updatePortalCount = (count) => {
    const next = Math.max(0, count);
    if (next === portalCount) return;
    portalCount = next;
    if (portalCount > 0 && enabled && !reducedMotion && ctx) {
      ensureAmbientNodes();
    }
    syncAmbientLevel();
  };

  const playPortalOpen = (scaleHint = 1) => {
    if (!enabled || disposed) return;

    const audio = ensureContext();
    if (!audio || !compressor || !noiseBuffer || !reverb) return;
    if (activeVoices >= 5) return;

    try {
      const sizeFactor = clamp(scaleHint, 0.8, 1.25);
      const pitchScale = 1 / Math.pow(sizeFactor, 0.32);
      const voiceGainScale = 1 / Math.sqrt(1 + activeVoices * 0.8);
      const t0 = audio.currentTime + 0.01;

      const voiceDry = audio.createGain();
      voiceDry.gain.setValueAtTime(voiceGainScale, t0);
      voiceDry.connect(compressor);

      const voiceWet = audio.createGain();
      voiceWet.gain.setValueAtTime(voiceGainScale * 0.85, t0);
      voiceWet.connect(reverb);

      activeVoices += 1;

      const cleanupVoice = () => {
        activeVoices = Math.max(0, activeVoices - 1);
        try {
          voiceDry.disconnect();
          voiceWet.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };

      if (reducedMotion) {
        // Calm, hollow low-frequency swell for reduced-motion preference
        const gentleOsc = audio.createOscillator();
        const gentleGain = audio.createGain();
        const gentleFilter = audio.createBiquadFilter();

        gentleFilter.type = "lowpass";
        gentleFilter.frequency.setValueAtTime(125, t0);

        gentleOsc.type = "sine";
        gentleOsc.frequency.setValueAtTime(58 * pitchScale, t0);
        gentleOsc.frequency.exponentialRampToValueAtTime(
          36 * pitchScale,
          t0 + 0.72
        );

        gentleGain.gain.setValueAtTime(0.0001, t0);
        gentleGain.gain.linearRampToValueAtTime(0.2, t0 + 0.16);
        gentleGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.78);

        gentleOsc.connect(gentleFilter);
        gentleFilter.connect(gentleGain);
        gentleGain.connect(voiceDry);
        gentleGain.connect(voiceWet);

        gentleOsc.onended = cleanupVoice;
        gentleOsc.start(t0);
        gentleOsc.stop(t0 + 0.82);
        return;
      }

      const randOffsetA = Math.random() * 0.75;
      const randOffsetB = Math.random() * 0.75;

      // =========================================================
      // A. PRE-OPENING TENSION (0.00s -> 0.24s)
      // Rising hollow resonance + vacuum suction before the tear snaps
      // =========================================================
      const tensionOscA = audio.createOscillator();
      const tensionOscB = audio.createOscillator();
      const tensionFilter = audio.createBiquadFilter();
      const tensionGain = audio.createGain();

      tensionOscA.type = "triangle";
      tensionOscA.frequency.setValueAtTime(36 * pitchScale, t0);
      tensionOscA.frequency.exponentialRampToValueAtTime(
        56 * pitchScale,
        t0 + 0.2
      );

      // Slightly detuned fifth creates eerie hollow beat frequency
      tensionOscB.type = "sine";
      tensionOscB.frequency.setValueAtTime(54.8 * pitchScale, t0);
      tensionOscB.frequency.exponentialRampToValueAtTime(
        84 * pitchScale,
        t0 + 0.2
      );

      tensionFilter.type = "bandpass";
      tensionFilter.Q.setValueAtTime(3.6, t0);
      tensionFilter.frequency.setValueAtTime(78, t0);
      tensionFilter.frequency.exponentialRampToValueAtTime(240, t0 + 0.21);

      tensionGain.gain.setValueAtTime(0.0001, t0);
      tensionGain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.17);
      tensionGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.27);

      tensionOscA.connect(tensionFilter);
      tensionOscB.connect(tensionFilter);
      tensionFilter.connect(tensionGain);
      tensionGain.connect(voiceDry);
      tensionGain.connect(voiceWet);

      // Reverse-swell vacuum pull right before tearing
      const pullNoise = audio.createBufferSource();
      const pullFilter = audio.createBiquadFilter();
      const pullGain = audio.createGain();
      pullNoise.buffer = noiseBuffer;
      pullNoise.playbackRate.setValueAtTime(0.75, t0);
      pullFilter.type = "bandpass";
      pullFilter.Q.setValueAtTime(2.4, t0);
      pullFilter.frequency.setValueAtTime(140, t0);
      pullFilter.frequency.exponentialRampToValueAtTime(420, t0 + 0.18);
      pullGain.gain.setValueAtTime(0.0001, t0);
      pullGain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.16);
      pullGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);

      pullNoise.connect(pullFilter);
      pullFilter.connect(pullGain);
      pullGain.connect(voiceWet);

      // =========================================================
      // B. DIMENSIONAL TEARING (0.10s -> 0.52s)
      // Irregular, unstable reality-ripping textures (curves, not clean sweeps)
      // =========================================================
      const tearStart = t0 + 0.1;
      const tearDur = 0.4;

      // 1) Low-mid distorted spatial rip with jagged frequency curve
      const tearShaper = audio.createWaveShaper();
      tearShaper.curve = shaperCurve;
      tearShaper.oversample = "2x";

      const tearMidNoise = audio.createBufferSource();
      tearMidNoise.buffer = noiseBuffer;
      tearMidNoise.playbackRate.setValueAtTime(0.95 * pitchScale, tearStart);

      const tearMidFilter = audio.createBiquadFilter();
      tearMidFilter.type = "bandpass";
      tearMidFilter.Q.setValueAtTime(3.1, tearStart);
      tearMidFilter.frequency.setValueCurveAtTime(
        buildIrregularCurve(
          [
            260, 620, 340, 880, 460, 1080, 520, 940, 390, 720, 310, 480, 220,
            165,
          ].map((f) => f * pitchScale),
          80,
          2400
        ),
        tearStart,
        tearDur
      );

      const tearMidGain = audio.createGain();
      tearMidGain.gain.setValueCurveAtTime(
        buildIrregularCurve(
          [
            0.01, 0.24, 0.14, 0.34, 0.21, 0.36, 0.18, 0.31, 0.15, 0.22, 0.11,
            0.05, 0.0001,
          ],
          0.0001,
          0.5
        ),
        tearStart,
        tearDur
      );

      tearMidNoise.connect(tearMidFilter);
      tearMidFilter.connect(tearShaper);
      tearShaper.connect(tearMidGain);
      tearMidGain.connect(voiceDry);
      tearMidGain.connect(voiceWet);

      // 2) Deep sub-bass tear rumble underneath the mid rip
      const tearSubNoise = audio.createBufferSource();
      tearSubNoise.buffer = noiseBuffer;
      tearSubNoise.loop = true;
      tearSubNoise.playbackRate.setValueAtTime(0.38, tearStart);

      const tearSubFilter = audio.createBiquadFilter();
      tearSubFilter.type = "lowpass";
      tearSubFilter.Q.setValueAtTime(1.6, tearStart);
      tearSubFilter.frequency.setValueCurveAtTime(
        buildIrregularCurve(
          [110, 175, 130, 210, 145, 190, 120, 95, 72],
          45,
          300
        ),
        tearStart,
        0.44
      );

      const tearSubGain = audio.createGain();
      tearSubGain.gain.setValueAtTime(0.0001, tearStart);
      tearSubGain.gain.linearRampToValueAtTime(0.3, tearStart + 0.09);
      tearSubGain.gain.exponentialRampToValueAtTime(0.0001, tearStart + 0.5);

      tearSubNoise.connect(tearSubFilter);
      tearSubFilter.connect(tearSubGain);
      tearSubGain.connect(voiceDry);

      // 3) Restrained fractured high-spatial crackle (sent mostly to dark reverb)
      const gritNoise = audio.createBufferSource();
      gritNoise.buffer = noiseBuffer;
      gritNoise.playbackRate.setValueAtTime(1.45, tearStart);

      const gritFilter = audio.createBiquadFilter();
      gritFilter.type = "bandpass";
      gritFilter.Q.setValueAtTime(2.6, tearStart);
      gritFilter.frequency.setValueCurveAtTime(
        buildIrregularCurve(
          [1150, 1950, 980, 2150, 1320, 1780, 860, 620],
          400,
          2800
        ),
        tearStart + 0.02,
        0.34
      );

      const gritGain = audio.createGain();
      gritGain.gain.setValueCurveAtTime(
        buildIrregularCurve(
          [0.005, 0.13, 0.04, 0.15, 0.05, 0.12, 0.03, 0.0001],
          0.0001,
          0.2
        ),
        tearStart + 0.02,
        0.34
      );

      gritNoise.connect(gritFilter);
      gritFilter.connect(gritGain);
      gritGain.connect(voiceWet);

      // =========================================================
      // C. OPENING IMPACT & SUPERNATURAL VOID RESONANCE (~0.43s -> 2.3s)
      // Heavy, controlled dimensional thud as the 0.54s tear finishes opening
      // =========================================================
      const impactStart = t0 + 0.43;

      const impactSub = audio.createOscillator();
      const impactSubGain = audio.createGain();
      impactSub.type = "sine";
      impactSub.frequency.setValueAtTime(84 * pitchScale, impactStart);
      impactSub.frequency.exponentialRampToValueAtTime(
        28 * pitchScale,
        impactStart + 0.62
      );
      impactSubGain.gain.setValueAtTime(0.0001, impactStart);
      impactSubGain.gain.linearRampToValueAtTime(0.4, impactStart + 0.03);
      impactSubGain.gain.exponentialRampToValueAtTime(
        0.0001,
        impactStart + 0.78
      );
      impactSub.connect(impactSubGain);
      impactSubGain.connect(voiceDry);

      const impactAir = audio.createBufferSource();
      const impactAirFilter = audio.createBiquadFilter();
      const impactAirGain = audio.createGain();
      impactAir.buffer = noiseBuffer;
      impactAir.playbackRate.setValueAtTime(0.5, impactStart);
      impactAirFilter.type = "lowpass";
      impactAirFilter.frequency.setValueAtTime(185, impactStart);
      impactAirFilter.frequency.exponentialRampToValueAtTime(
        48,
        impactStart + 0.45
      );
      impactAirGain.gain.setValueAtTime(0.0001, impactStart);
      impactAirGain.gain.linearRampToValueAtTime(0.24, impactStart + 0.025);
      impactAirGain.gain.exponentialRampToValueAtTime(
        0.0001,
        impactStart + 0.5
      );
      impactAir.connect(impactAirFilter);
      impactAirFilter.connect(impactAirGain);
      impactAirGain.connect(voiceDry);
      impactAirGain.connect(voiceWet);

      // Hollow supernatural abyss resonance trailing after impact
      const resFilter = audio.createBiquadFilter();
      resFilter.type = "lowpass";
      resFilter.frequency.setValueAtTime(240, impactStart);
      resFilter.frequency.exponentialRampToValueAtTime(110, impactStart + 1.65);

      const resGain = audio.createGain();
      resGain.gain.setValueAtTime(0.0001, impactStart);
      resGain.gain.linearRampToValueAtTime(0.07, impactStart + 0.14);
      resGain.gain.exponentialRampToValueAtTime(0.0001, impactStart + 1.75);

      const resOscA = audio.createOscillator();
      resOscA.type = "sine";
      resOscA.frequency.setValueAtTime(55 * pitchScale, impactStart);
      resOscA.frequency.exponentialRampToValueAtTime(
        51 * pitchScale,
        impactStart + 1.7
      );

      const resOscB = audio.createOscillator();
      resOscB.type = "sine";
      // Dark minor/tritone-adjacent void interval
      resOscB.frequency.setValueAtTime(81.5 * pitchScale, impactStart);
      resOscB.frequency.exponentialRampToValueAtTime(
        76 * pitchScale,
        impactStart + 1.7
      );

      resOscA.connect(resFilter);
      resOscB.connect(resFilter);
      resFilter.connect(resGain);
      resGain.connect(voiceWet);

      // Cleanup voice counter after the longest tail ends
      resOscA.onended = cleanupVoice;

      tensionOscA.start(t0);
      tensionOscA.stop(t0 + 0.28);
      tensionOscB.start(t0);
      tensionOscB.stop(t0 + 0.28);
      pullNoise.start(t0, randOffsetA);
      pullNoise.stop(t0 + 0.24);

      tearMidNoise.start(tearStart, randOffsetB);
      tearMidNoise.stop(tearStart + tearDur + 0.02);
      tearSubNoise.start(tearStart, randOffsetA);
      tearSubNoise.stop(tearStart + 0.52);
      gritNoise.start(tearStart + 0.02, randOffsetB);
      gritNoise.stop(tearStart + 0.38);

      impactSub.start(impactStart);
      impactSub.stop(impactStart + 0.8);
      impactAir.start(impactStart, randOffsetA);
      impactAir.stop(impactStart + 0.52);

      resOscA.start(impactStart);
      resOscA.stop(impactStart + 1.8);
      resOscB.start(impactStart);
      resOscB.stop(impactStart + 1.8);
    } catch {
      activeVoices = Math.max(0, activeVoices - 1);
    }
  };

  const dispose = () => {
    disposed = true;
    portalCount = 0;

    try {
      if (ambientNoise) ambientNoise.stop();
    } catch {
      // Ignore
    }
    try {
      if (ambientSub) ambientSub.stop();
    } catch {
      // Ignore
    }
    try {
      if (ambientLfo) ambientLfo.stop();
    } catch {
      // Ignore
    }
    try {
      if (masterGain) masterGain.disconnect();
    } catch {
      // Ignore
    }
    try {
      if (ctx && ctx.state !== "closed") {
        ctx.close().catch(() => {});
      }
    } catch {
      // Ignore
    }

    ctx = null;
    compressor = null;
    masterGain = null;
    reverb = null;
    reverbFilter = null;
    reverbWetGain = null;
    shaperCurve = null;
    noiseBuffer = null;
    ambientGain = null;
    ambientNoise = null;
    ambientBand = null;
    ambientSub = null;
    ambientSubGain = null;
    ambientLfo = null;
    ambientLfoGain = null;
  };

  return {
    unlock,
    setEnabled,
    setReducedMotion,
    updatePortalCount,
    playPortalOpen,
    dispose,
  };
}
