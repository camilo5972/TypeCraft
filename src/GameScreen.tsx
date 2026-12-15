import React, { useCallback, useEffect, useState } from 'react';
import type { Stage } from '@typegpu/kit/native/react';
import { useScene } from '@typegpu/kit/native/react';
import { Canvas } from 'react-native-webgpu';
import {
  usePanGesture,
  useTapGesture,
  GestureDetector,
  Pressable as GesturePressable,
  type PressableProps,
} from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import {
  Animated,
  Image,
  AppState,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BLOCK_NAMES,
  HOTBAR_BLOCKS,
  type PlayerPose,
  type PersistedChunkEdits,
} from './domain/blocks.ts';
import type { ChunkEditSnapshot } from './domain/terrain.ts';
import { createSceneOnWorker } from './hosts.ts';
import { createScene, type SceneOptions } from './scene.ts';
import { saveChunkEdits, savePlayerPose, type WorldRecord } from './storage/worldDatabase.ts';

const JOYSTICK_SIZE = 112;
const THUMB_SIZE = 37;
const THUMB_TRAVEL = (JOYSTICK_SIZE - THUMB_SIZE) / 2 - 2;
const PLAYER_SAVE_INTERVAL_MS = 4_000;

const ICONS = [
  undefined,
  require('../assets/blocks/1.png'),
  require('../assets/blocks/2.png'),
  require('../assets/blocks/3.png'),
  require('../assets/blocks/4.png'),
  require('../assets/blocks/5.png'),
  require('../assets/blocks/6.png'),
  require('../assets/blocks/7.png'),
  require('../assets/blocks/8.png'),
];

type GameScene = Awaited<ReturnType<typeof createScene>>;

function formatCoordinate(value: number) {
  return Math.floor(value).toString().padStart(3, '0');
}

function maxRate60() {
  'worklet';
  return 60;
}

function movement({ scene }: Stage<GameScene>, x: number, forward: number) {
  'worklet';
  scene.game.setMovement(x, forward);
}

function look({ scene }: Stage<GameScene>, dx: number, dy: number) {
  'worklet';
  scene.game.look(dx, dy);
}

function jump({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.requestJump();
}

function toggleFlight({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.toggleFlight();
}

function flyVertical({ scene }: Stage<GameScene>, direction: number) {
  'worklet';
  scene.game.setFlyVertical(direction);
}

function beginBreaking({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.startBreaking();
}

function endBreaking({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.stopBreaking();
}

function placeBlock({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.place();
}

function chooseBlock({ scene }: Stage<GameScene>, index: number) {
  'worklet';
  scene.game.selectHotbar(index);
}

function readPlayerPose({ scene }: Stage<GameScene>) {
  'worklet';
  return scene.game.snapshot();
}

function coordinateLabel(pose: PlayerPose) {
  return [
    'X',
    formatCoordinate(pose.x),
    'Y',
    formatCoordinate(pose.y),
    'Z',
    formatCoordinate(pose.z),
  ].join(' ');
}

const Coordinates = React.memo(function Coordinates({
  initial,
  ref,
}: {
  initial: PlayerPose;
  ref: React.Ref<(label: string) => void>;
}) {
  const [label, setLabel] = useState(() => coordinateLabel(initial));
  React.useImperativeHandle(ref, () => setLabel, []);
  return (
    <View style={styles.coords}>
      <Text style={styles.coordsText}>{label}</Text>
    </View>
  );
});

function ControlButton({
  label,
  caption,
  accent = false,
  small = false,
  ...handlers
}: {
  simultaneousWith?: NonNullable<PressableProps['simultaneousWith']>;
  label: string;
  caption?: string;
  onPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  accent?: boolean;
  small?: boolean;
}) {
  return (
    <GesturePressable
      {...handlers}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.actionButton,
        accent && styles.actionButtonAccent,
        small && styles.actionButtonSmall,
        pressed && styles.actionPressed,
      ]}
    >
      <Text style={[styles.actionLabel, small && styles.actionLabelSmall]}>{label}</Text>
      {caption ? <Text style={styles.actionCaption}>{caption}</Text> : null}
    </GesturePressable>
  );
}

export function GameScreen({
  world,
  chunks,
  onBack,
}: {
  world: WorldRecord;
  chunks: readonly PersistedChunkEdits[];
  onBack: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [flying, setFlying] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState(world.selectedBlock);
  const updateCoordinates = React.useRef<((label: string) => void) | null>(null);
  const lastSaved = React.useRef<PlayerPose | undefined>(world.hasStarted ? world : undefined);
  const [saveError, setSaveError] = useState('');
  const onChunkEdits = useCallback(
    (snapshot: ChunkEditSnapshot) => {
      void saveChunkEdits(world.id, snapshot.chunkX, snapshot.chunkZ, snapshot.edits).catch(
        (cause: unknown) => {
          setSaveError(cause instanceof Error ? cause.message : 'Could not save the world.');
        },
      );
    },
    [world.id],
  );
  const sceneOptions: SceneOptions = {
    worldId: world.id,
    seed: world.seed,
    hasStarted: world.hasStarted,
    chunks,
    player: world,
    onTerrainReady: () => setReady(true),
    onChunkEdits,
  };
  const { canvas, scene, error } = useScene(createSceneOnWorker, sceneOptions, {
    paused,
    maxRate: maxRate60,
    maxPixelRatio: 1.5,
  });
  const send = scene?.send;

  const lookGesture = usePanGesture({
    minDistance: 1,
    maxPointers: 2,
    onUpdate: (event) => {
      'worklet';
      send?.(look, -event.changeX, -event.changeY);
    },
  });
  const [thumb] = useState(() => new Animated.ValueXY());
  const moveThumb = useCallback(
    (x: number, y: number) => {
      thumb.setValue({ x, y });
    },
    [thumb],
  );

  const moveGesture = usePanGesture({
    minDistance: 1,
    maxPointers: 2,
    onUpdate: (event) => {
      'worklet';
      const { translationX, translationY } = event;
      const scale = THUMB_TRAVEL / Math.max(THUMB_TRAVEL, Math.hypot(translationX, translationY));
      scheduleOnRN(moveThumb, translationX * scale, translationY * scale);
      const x = Math.max(-1, Math.min(1, event.translationX / 44));
      const forward = Math.max(-1, Math.min(1, -event.translationY / 44));
      send?.(movement, x, forward);
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(moveThumb, 0, 0);
      send?.(movement, 0, 0);
    },
  });

  const jumpGesture = useTapGesture({
    simultaneousWith: [moveGesture, lookGesture],
    onBegin: () => {
      'worklet';
      send?.(jump);
    },
  });

  const placeGesture = useTapGesture({
    simultaneousWith: [moveGesture, lookGesture],
    onBegin: () => {
      'worklet';
      send?.(placeBlock);
    },
  });

  const persistPlayer = useCallback(async () => {
    if (!scene) return;
    try {
      const pose = await scene.run(readPlayerPose);
      const previous = lastSaved.current;
      if (
        previous &&
        previous.x === pose.x &&
        previous.y === pose.y &&
        previous.z === pose.z &&
        previous.yaw === pose.yaw &&
        previous.pitch === pose.pitch &&
        previous.selectedBlock === pose.selectedBlock
      )
        return;
      updateCoordinates.current?.(coordinateLabel(pose));
      await savePlayerPose(world.id, pose);
      lastSaved.current = pose;
      setSaveError('');
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'Could not save your position.');
    }
  }, [scene, world.id]);

  useEffect(() => {
    if (!scene) return;
    const interval = setInterval(() => void persistPlayer(), PLAYER_SAVE_INTERVAL_MS);
    // Pause, exit and background save before the scene worker is disposed.
    return () => clearInterval(interval);
  }, [persistPlayer, scene]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'inactive' || state === 'background') void persistPlayer();
    });
    return () => subscription.remove();
  }, [persistPlayer]);

  async function pauseGame() {
    await persistPlayer();
    send?.(movement, 0, 0);
    setPaused(true);
  }

  async function exitGame() {
    await persistPlayer();
    setPaused(false);
    onBack();
  }

  const selectedIndex = Math.max(0, HOTBAR_BLOCKS.indexOf(selectedBlock));

  return (
    <>
      <StatusBar hidden />
      <View style={styles.screen}>
        <GestureDetector gesture={lookGesture}>
          <Canvas {...canvas} style={styles.canvas} />
        </GestureDetector>

        <View pointerEvents="none" style={styles.crosshair}>
          <View style={styles.crosshairHorizontal} />
          <View style={styles.crosshairVertical} />
        </View>

        <SafeAreaView pointerEvents="box-none" style={styles.hud}>
          <View style={styles.topBar}>
            <View style={styles.worldBadge}>
              <View style={styles.liveDot} />
              <Text numberOfLines={1} style={styles.worldTitle}>
                {world.name}
              </Text>
              <Text style={styles.modeLabel}>CREATIVE</Text>
            </View>
            <Coordinates initial={world} ref={updateCoordinates} />
            <Pressable
              accessibilityRole="button"
              onPress={() => void pauseGame()}
              style={styles.pauseButton}
            >
              <Text style={styles.pauseText}>Ⅱ</Text>
            </Pressable>
          </View>

          <View style={styles.bottomHud}>
            <View style={styles.leftControls}>
              <GestureDetector gesture={moveGesture}>
                <View style={styles.joystickOuter}>
                  <View style={styles.joystickInner}>
                    <Animated.View
                      pointerEvents="none"
                      style={[styles.joystickThumb, { transform: thumb.getTranslateTransform() }]}
                    />
                  </View>
                  <Text style={styles.joystickHint}>MOVE</Text>
                </View>
              </GestureDetector>
              <View style={styles.flightControls}>
                <ControlButton
                  label="↟"
                  caption="FLY"
                  small
                  accent={false}
                  onPress={() => {
                    send?.(toggleFlight);
                    setFlying((value) => !value);
                  }}
                />
                {flying && (
                  <View style={styles.verticalButtons}>
                    <ControlButton
                      label="＋"
                      small
                      simultaneousWith={[moveGesture, lookGesture]}
                      onPressIn={() => send?.(flyVertical, 1)}
                      onPressOut={() => send?.(flyVertical, 0)}
                    />
                    <ControlButton
                      label="−"
                      small
                      simultaneousWith={[moveGesture, lookGesture]}
                      onPressIn={() => send?.(flyVertical, -1)}
                      onPressOut={() => send?.(flyVertical, 0)}
                    />
                  </View>
                )}
              </View>
            </View>

            <View style={styles.centerControls}>
              <View style={styles.hotbar}>
                {HOTBAR_BLOCKS.map((block, index) => {
                  const selected = index === selectedIndex;
                  return (
                    <Pressable
                      key={block}
                      accessibilityRole="button"
                      accessibilityLabel={`Select ${BLOCK_NAMES[block]}`}
                      onPress={() => {
                        send?.(chooseBlock, index);
                        setSelectedBlock(block);
                      }}
                      style={[styles.hotbarSlot, selected && styles.hotbarSelected]}
                    >
                      <Image source={ICONS[block]} style={styles.blockSwatch} />
                      <Text style={[styles.slotIndex, selected && styles.slotIndexSelected]}>
                        {index + 1}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.rightControls}>
              <GestureDetector gesture={jumpGesture}>
                <View
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Jump"
                  onAccessibilityTap={() => send?.(jump)}
                  style={[styles.actionButton, styles.actionButtonSmall]}
                >
                  <Text style={[styles.actionLabel, styles.actionLabelSmall]}>＋</Text>
                  <Text style={styles.actionCaption}>JUMP</Text>
                </View>
              </GestureDetector>
              <GestureDetector gesture={placeGesture}>
                <View
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Place"
                  style={styles.actionButton}
                >
                  <Text style={styles.actionLabel}>▦</Text>
                  <Text style={styles.actionCaption}>PLACE</Text>
                </View>
              </GestureDetector>
              <ControlButton
                label="▧"
                caption="BREAK"
                simultaneousWith={[moveGesture, lookGesture]}
                accent
                onPressIn={() => send?.(beginBreaking)}
                onPressOut={() => send?.(endBreaking)}
              />
            </View>
          </View>
        </SafeAreaView>

        {!ready && !error && (
          <View style={styles.worldCover} accessibilityViewIsModal>
            <Image source={require('../assets/launch-cabin.png')} style={styles.cabin} />
            <Text style={styles.opening} numberOfLines={1}>
              Opening {world.name}…
            </Text>
          </View>
        )}

        {error ? (
          <View style={styles.errorOverlay}>
            <Text style={styles.errorTitle}>Could not start WebGPU</Text>
            <Text style={styles.errorText}>{error.message}</Text>
            <Pressable onPress={onBack} style={styles.errorButton}>
              <Text style={styles.errorButtonText}>Back to Worlds</Text>
            </Pressable>
          </View>
        ) : null}

        {saveError ? (
          <View pointerEvents="none" style={styles.saveNotice}>
            <Text style={styles.saveNoticeText}>Save error: {saveError}</Text>
          </View>
        ) : null}

        {paused && !error ? (
          <View style={styles.pauseOverlay}>
            <View style={styles.pauseCard}>
              <Text style={styles.pauseKicker}>GAME PAUSED</Text>
              <Text style={styles.pauseTitle}>{world.name}</Text>
              <Text style={styles.pauseDescription}>
                Your world is saved automatically on this device.
              </Text>
              <Pressable onPress={() => setPaused(false)} style={styles.resumeButton}>
                <Text style={styles.resumeText}>Resume Game</Text>
              </Pressable>
              <Pressable onPress={() => void exitGame()} style={styles.exitButton}>
                <Text style={styles.exitText}>Back to My Worlds</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden', backgroundColor: '#83b9e8' },
  canvas: { ...StyleSheet.absoluteFill },
  worldCover: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#10191e',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  cabin: { width: 156, height: 156, resizeMode: 'contain' },
  opening: { color: '#f0f3e8', fontSize: 16, fontWeight: '600' },
  hud: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 11,
  },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  worldBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '39%',
    paddingVertical: 8,
    paddingHorizontal: 11,
    backgroundColor: 'rgba(17,23,28,0.76)',
    borderWidth: 1,
    borderColor: 'rgba(229,235,224,0.42)',
  },
  liveDot: { width: 7, height: 7, backgroundColor: '#9bcf5b' },
  worldTitle: { color: '#f0f3e8', fontSize: 12, fontWeight: '800', maxWidth: 150 },
  modeLabel: {
    color: '#aac58c',
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 1.1,
    marginLeft: 5,
  },
  coords: {
    marginLeft: 'auto',
    paddingVertical: 7,
    paddingHorizontal: 10,
    backgroundColor: 'rgba(17,23,28,0.65)',
    borderWidth: 1,
    borderColor: 'rgba(229,235,224,0.28)',
  },
  coordsText: {
    color: '#e3ead8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  pauseButton: {
    height: 40,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(17,23,28,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(229,235,224,0.42)',
  },
  pauseText: { color: '#f1f3ea', fontSize: 21, fontWeight: '800' },
  crosshair: {
    position: 'absolute',
    width: 18,
    height: 18,
    left: '50%',
    top: '50%',
    marginLeft: -9,
    marginTop: -9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  crosshairHorizontal: {
    position: 'absolute',
    width: 15,
    height: 2,
    backgroundColor: '#f5f4dc',
    borderWidth: 0.5,
    borderColor: '#26312a',
  },
  crosshairVertical: {
    position: 'absolute',
    width: 2,
    height: 15,
    backgroundColor: '#f5f4dc',
    borderWidth: 0.5,
    borderColor: '#26312a',
  },
  bottomHud: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    minHeight: 105,
    marginHorizontal: -10,
  },
  leftControls: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, width: '28%' },
  joystickOuter: {
    width: JOYSTICK_SIZE,
    height: JOYSTICK_SIZE,
    borderRadius: JOYSTICK_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(242,245,230,0.45)',
    backgroundColor: 'rgba(20,27,31,0.32)',
  },
  joystickInner: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(242,245,230,0.25)',
    backgroundColor: 'rgba(18,24,27,0.28)',
  },
  joystickThumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2,
    borderColor: 'rgba(250,250,238,0.68)',
    backgroundColor: 'rgba(215,224,203,0.58)',
  },
  joystickHint: {
    position: 'absolute',
    bottom: -14,
    color: '#f2f3e9',
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 1.2,
    textShadowColor: '#19231c',
    textShadowRadius: 4,
  },
  flightControls: { alignItems: 'center', gap: 4, paddingBottom: 4 },
  verticalButtons: { flexDirection: 'column', gap: 2 },
  centerControls: { alignItems: 'center', justifyContent: 'flex-end', flex: 1, minWidth: 0 },
  hotbar: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'center',
    padding: 4,
    backgroundColor: 'rgba(20,23,25,0.76)',
    borderWidth: 2,
    borderColor: 'rgba(229,235,224,0.64)',
  },
  hotbarSlot: {
    flex: 1,
    minWidth: 26,
    maxWidth: 35,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(65,70,64,0.52)',
    marginHorizontal: 1,
  },
  hotbarSelected: {
    borderWidth: 2,
    borderColor: '#fff7bf',
    backgroundColor: 'rgba(144,147,116,0.66)',
    transform: [{ scale: 1.08 }],
  },
  blockSwatch: { width: 24, height: 24, marginBottom: 4 },
  slotIndex: {
    position: 'absolute',
    left: 2,
    top: 1,
    color: '#cdd2c6',
    fontSize: 7,
    fontWeight: '800',
  },
  slotIndexSelected: { color: '#fff7bf' },
  rightControls: {
    width: '28%',
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    gap: 6,
  },
  actionButton: {
    minWidth: 52,
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    backgroundColor: 'rgba(20,26,29,0.76)',
    borderWidth: 2,
    borderColor: 'rgba(239,241,226,0.57)',
  },
  actionButtonAccent: {
    borderColor: 'rgba(255,224,164,0.9)',
    backgroundColor: 'rgba(64,47,30,0.84)',
  },
  actionButtonSmall: { minWidth: 44, height: 44 },
  actionPressed: { opacity: 0.65, transform: [{ scale: 0.96 }] },
  actionLabel: { color: '#f2f2e9', fontSize: 21, lineHeight: 23, fontWeight: '900' },
  actionLabelSmall: { fontSize: 18 },
  actionCaption: {
    color: '#d6dfce',
    fontSize: 7,
    fontWeight: '900',
    letterSpacing: 0.7,
    marginTop: 2,
  },
  errorOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 35,
    backgroundColor: '#10151f',
  },
  errorTitle: { color: '#fff1e9', fontWeight: '900', fontSize: 21 },
  errorText: {
    color: '#ffb3a8',
    marginTop: 12,
    maxWidth: 600,
    textAlign: 'center',
    fontSize: 13,
    lineHeight: 20,
  },
  errorButton: {
    marginTop: 20,
    backgroundColor: '#94c864',
    paddingVertical: 12,
    paddingHorizontal: 17,
  },
  errorButtonText: { color: '#16220f', fontWeight: '900' },
  saveNotice: {
    position: 'absolute',
    top: 60,
    alignSelf: 'center',
    padding: 8,
    backgroundColor: '#552f2f',
  },
  saveNoticeText: { color: '#ffe0dc', fontSize: 10 },
  pauseOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(12,17,15,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  pauseCard: {
    width: '62%',
    maxWidth: 460,
    minWidth: 320,
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingVertical: 24,
    backgroundColor: '#1b261c',
    borderWidth: 2,
    borderColor: '#8ca76a',
  },
  pauseKicker: { color: '#9bc76f', fontSize: 9, fontWeight: '900', letterSpacing: 2 },
  pauseTitle: { color: '#f2f3e9', fontSize: 23, fontWeight: '900', marginTop: 7 },
  pauseDescription: {
    color: '#aab39f',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 7,
    marginBottom: 17,
  },
  resumeButton: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 12,
    backgroundColor: '#97c765',
    borderWidth: 2,
    borderColor: '#c4df8c',
  },
  resumeText: { color: '#17230f', fontSize: 13, fontWeight: '900' },
  exitButton: { padding: 12, marginTop: 2 },
  exitText: { color: '#c0c9b8', fontWeight: '700', fontSize: 12 },
});
