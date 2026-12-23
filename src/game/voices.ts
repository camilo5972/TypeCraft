import { useCallback, useEffect, useRef } from 'react';
import { requireOptionalNativeModule } from 'expo';
import type { AudioPlayer } from 'expo-audio';
import { limits, type Voice } from './animals.ts';

const sheep = require('../../assets/animals/sheep.mp3');
const cluck = require('../../assets/animals/cluck.wav');
const grunt = require('../../assets/animals/grunt.wav');
const sounds = {
  pig: {
    call: { source: grunt, volume: 0.65, rate: 1 },
    alert: { source: grunt, volume: 0.88, rate: 1.45 },
    step: { source: require('../../assets/animals/step.wav'), volume: 0.38, rate: 0.85 },
    graze: { source: require('../../assets/animals/graze.wav'), volume: 0.52, rate: 0.78 },
  },
  chicken: {
    call: { source: cluck, volume: 0.55, rate: 1 },
    alert: { source: cluck, volume: 0.85, rate: 1.35 },
    step: { source: require('../../assets/animals/step.wav'), volume: 0.2, rate: 1.6 },
    graze: { source: require('../../assets/animals/step.wav'), volume: 0.28, rate: 1.9 },
  },
  sheep: {
    call: { source: sheep, volume: 0.65, rate: 1 },
    alert: { source: sheep, volume: 0.9, rate: 1.28 },
    step: { source: require('../../assets/animals/step.wav'), volume: 0.35, rate: 1 },
    graze: { source: require('../../assets/animals/graze.wav'), volume: 0.55, rate: 1 },
  },
};
export function useAnimalSounds(paused: boolean) {
  const pool = useRef<{ player: AudioPlayer; until: number }[]>([]);
  const muted = useRef(paused);
  useEffect(() => {
    muted.current = paused;
    if (paused) for (const slot of pool.current) slot.player.pause();
  }, [paused]);
  useEffect(
    () => () => {
      for (const slot of pool.current) slot.player.remove();
      pool.current = [];
    },
    [],
  );
  return useCallback<Voice>((kind, event, gain) => {
    if (muted.current || !requireOptionalNativeModule('ExpoAudio')) return;
    const now = Date.now();
    let slot = pool.current.find((s) => s.until < now && !s.player.playing);
    if (!slot && pool.current.length >= limits.voices) return;
    const sound = sounds[kind][event];
    if (!slot) {
      const audio: typeof import('expo-audio') = require('expo-audio');
      slot = { player: audio.createAudioPlayer(sound.source), until: 0 };
      pool.current.push(slot);
    } else slot.player.replace(sound.source);
    slot.until = now + 150;
    slot.player.volume = sound.volume * gain;
    slot.player.setPlaybackRate(sound.rate);
    slot.player.play();
  }, []);
}
