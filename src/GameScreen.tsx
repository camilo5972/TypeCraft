import { maxSceneRatio } from './renderer/resolution.ts';
import { previews } from './skinPreviews.ts';
import { skinNames, skinId, MAX_PLAYERS } from './game/multiplayer.ts';
import type { NameTag } from './scene.ts';
import type { Match } from './Match.ts';
import type { Packet } from './game/multiplayer.ts';
import { useAnimalSounds } from './game/voices.ts';
import * as Haptics from 'expo-haptics';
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
import { createSynchronizable, scheduleOnRN } from 'react-native-worklets';
import {
  Animated,
  Modal,
  ScrollView,
  Image,
  AppState,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BLOCK_NAMES,
  type BlockId,
  HOTBAR_BLOCKS,
  type PlayerPose,
  type PersistedChunkEdits,
} from './domain/blocks.ts';
import type { ChunkEditSnapshot } from './domain/terrain.ts';
import { createSceneOnWorker } from './hosts.ts';
import { createScene, type SceneOptions } from './scene.ts';
import { ResourceGallery, ResourceIcon } from './ResourceGallery.tsx';
import {
  saveFavorites,
  saveChunkEdits,
  savePlayerPose,
  type WorldRecord,
} from './storage/worldDatabase.ts';

const JOYSTICK_SIZE = 112;
const THUMB_SIZE = 37;
const THUMB_TRAVEL = (JOYSTICK_SIZE - THUMB_SIZE) / 2 - 2;
const PLAYER_SAVE_INTERVAL_MS = 4_000;

type GameScene = Awaited<ReturnType<typeof createScene>>;

function formatCoordinate(value: number) {
  return Math.floor(value).toString().padStart(3, '0');
}

function impact(style: Haptics.ImpactFeedbackStyle) {
  void Haptics.impactAsync(style).catch(() => {
    // Haptics are optional on devices without native support.
  });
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

function beginAttacking({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.command('startAttacking');
}

function endAttacking({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.command('stopAttacking');
}

function beginBreaking({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.command('startBreaking');
}

function endBreaking({ scene }: Stage<GameScene>) {
  'worklet';
  scene.game.command('stopBreaking');
}

function placeBlock({ scene }: Stage<GameScene>, expectDoor: boolean) {
  'worklet';
  scene.game.command(expectDoor ? 'door' : 'place');
}

function chooseBlock({ scene }: Stage<GameScene>, block: BlockId) {
  'worklet';
  scene.game.selectBlock(block);
}

function networkUpdate({ scene }: Stage<GameScene>, packet: Packet | string | null) {
  'worklet';
  if (packet) scene.game.receive(typeof packet === 'string' ? JSON.parse(packet) : packet);
  else scene.game.disconnect();
}
function readPlayerPose({ scene }: Stage<GameScene>) {
  'worklet';
  return {
    pose: scene.game.snapshot(),
    animals: scene.game.role === 'guest' ? undefined : scene.game.animals.snapshot(),
  };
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

function PlayerNames({ match, ref }: { match: Match; ref: React.Ref<(tags: NameTag[]) => void> }) {
  const [tags, setTags] = useState<NameTag[]>([]);
  React.useImperativeHandle(ref, () => setTags, []);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {tags.map(({ id, x, y, showName }) => (
        <View
          key={id}
          style={[
            styles.tagAnchor,
            { left: (x * 100 + '%') as `${number}%`, top: (y * 100 + '%') as `${number}%` },
          ]}
        >
          {showName ? (
            <Text numberOfLines={1} style={styles.tagText}>
              {match.names[id]}
            </Text>
          ) : (
            <View style={styles.playerMarker} />
          )}
        </View>
      ))}
    </View>
  );
}
function PlayerCount({ match, onOpen }: { match: Match; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const ids = React.useSyncExternalStore(match.observeCount, match.getPlayers);
  const total = ids.length;
  const close = () => setOpen(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Show connected players"
        onPress={() => {
          onOpen();
          setOpen(true);
        }}
        accessibilityLabel={total + ' connected ' + (total === 1 ? 'player' : 'players')}
        style={[styles.hudControl, styles.playerCount]}
      >
        <View style={{ alignItems: 'center', gap: 2 }}>
          <View style={{ width: 8, height: 8, backgroundColor: '#bef47b' }} />
          <View style={{ width: 14, height: 6, backgroundColor: '#bef47b' }} />
        </View>
        <Text style={styles.countText}>{total}</Text>
      </Pressable>
      <Modal
        transparent
        visible={open}
        animationType="fade"
        supportedOrientations={['landscape']}
        onRequestClose={close}
      >
        <SafeAreaView style={styles.rosterShade}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
          <View style={styles.rosterCard}>
            <View style={styles.rosterHeader}>
              <Text accessibilityRole="header" style={styles.rosterTitle}>
                Players
              </Text>
              <Text style={styles.countText}>
                {total} / {MAX_PLAYERS}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close players"
                onPress={close}
                style={styles.closePlayers}
              >
                <Text style={styles.rosterTitle}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: 6 }}>
              {ids.map((id) => {
                const skin = skinId(match.skins[id]);
                return (
                  <View key={id} style={styles.playerRow}>
                    <Image
                      accessible={false}
                      source={previews[skin]}
                      style={{ width: 30, height: 48 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.countText} numberOfLines={1} adjustsFontSizeToFit>
                        {match.names[id] || 'Player ' + (id + 1)}
                      </Text>
                      <Text style={styles.skinName}>{skinNames[skin]}</Text>
                    </View>
                    {match.playerId === id && <Text style={styles.skinName}>You</Text>}
                    {id === 0 && <Text style={styles.hostBadge}>HOST</Text>}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );
}
const Coordinates = React.memo(function Coordinates({
  initial,
  ref,
}: {
  initial: PlayerPose;
  ref: React.Ref<(label: string) => void>;
}) {
  const [label, setLabel] = useState(() => coordinateLabel(initial));
  const [expanded, setExpanded] = useState(false);
  React.useImperativeHandle(ref, () => setLabel, []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expanded ? `Hide coordinates. ${label}` : 'Show coordinates'}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded((value) => !value)}
      style={({ pressed }) => [
        styles.hudControl,
        !expanded && styles.squareControl,
        pressed && styles.actionPressed,
      ]}
    >
      {expanded ? (
        <Text style={styles.coordsText}>{label}</Text>
      ) : (
        <Image source={require('../assets/planet.png')} style={styles.planetIcon} />
      )}
    </Pressable>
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

function LoadingCabin() {
  const [translateY] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const float = Animated.loop(
      Animated.timing(translateY, {
        toValue: -10,
        duration: 2800,
        easing: (t) => (1 - Math.cos(2 * Math.PI * t)) / 2,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    float.start();
    return () => float.stop();
  }, [translateY]);

  return (
    <Animated.Image
      source={require('../assets/launch-cabin.png')}
      style={[styles.cabin, { transform: [{ translateY }] }]}
    />
  );
}

export function GameScreen({
  world,
  chunks,
  match,
  onBack,
}: {
  match: Match | undefined;
  world: WorldRecord;
  chunks: readonly PersistedChunkEdits[];
  onBack: () => void;
}) {
  const guest = match?.role === 'guest';
  const { right: rightInset } = useSafeAreaInsets();
  // Keep Android's navigation inset intact and reclaim part of the wider iOS landscape inset.
  const actionEdgeOffset = Platform.OS === 'ios' ? Math.min(22, Math.max(2, rightInset - 32)) : 2;
  const [terrainReady, setReady] = useState(false);
  const [hostReady, setHostReady] = useState(false);
  const ready = terrainReady && (!guest || hostReady);
  const [paused, setPaused] = useState(false);
  const [flying, setFlying] = useState(false);
  const [gallery, setGallery] = useState(false);
  const [favorites, setFavorites] = useState<readonly BlockId[]>(world.favorites ?? HOTBAR_BLOCKS);
  const [selectedBlock, setSelectedBlock] = useState(world.selectedBlock);
  const updateTags = React.useRef<((tags: NameTag[]) => void) | null>(null);
  const updateCoordinates = React.useRef<((label: string) => void) | null>(null);
  const lastAnimals = React.useRef(world.animals);
  const lastSaved = React.useRef<PlayerPose | undefined>(world.hasStarted ? world : undefined);
  const [saveError, setSaveError] = useState('');
  const onChunkEdits = useCallback(
    (snapshot: ChunkEditSnapshot) => {
      if (guest) return;
      void saveChunkEdits(world.id, snapshot.chunkX, snapshot.chunkZ, snapshot.edits).catch(
        (cause: unknown) => {
          setSaveError(cause instanceof Error ? cause.message : 'Could not save the world.');
        },
      );
    },
    [world.id, guest],
  );
  const onAnimalSound = useAnimalSounds(paused || gallery);
  const [placeAction, setPlaceAction] = useState<'Place' | 'Open' | 'Close'>('Place');
  // Only the UI thread writes these totals. The scene samples them once per frame.
  const [cameraInput] = useState(() =>
    Platform.OS === 'android'
      ? {
          x: createSynchronizable(0, { fixedType: true }),
          y: createSynchronizable(0, { fixedType: true }),
        }
      : undefined,
  );
  const sceneOptions: SceneOptions = {
    cameraInput,
    adaptiveResolution: Platform.OS === 'android',
    onTags: (tags) => updateTags.current?.(tags),
    role: match?.role,
    playerId: match?.playerId,
    skins: match?.skins ?? [],
    onPacket: (packet) => match?.send(packet),
    onAnimalSound,
    worldId: world.id,
    seed: world.seed,
    base: world.base ?? 'hills',
    layoutVersion: world.layoutVersion ?? 1,
    hasStarted: world.hasStarted,
    chunks,
    player: world,
    animals: world.animals,
    onTerrainReady: () => setReady(true),
    onPlaceAction: (action) => setPlaceAction(action),
    onBlockBroken: () => impact(Haptics.ImpactFeedbackStyle.Light),
    onLavaPulse: () => impact(Haptics.ImpactFeedbackStyle.Medium),
    onChunkEdits,
  };
  const { canvas, scene, error } = useScene(createSceneOnWorker, sceneOptions, {
    paused: !match && (paused || gallery),
    maxRate: maxRate60,
    maxPixelRatio: maxSceneRatio,
  });
  const send = scene?.send;
  useEffect(() => {
    if (!send) return;
    if (!match) {
      send(networkUpdate, null);
      return;
    }
    let first = true;
    return match.listen((packet) => {
      // Avoid recursively copying every property of every animal across worklet runtimes.
      send(networkUpdate, packet.animals?.length ? JSON.stringify(packet) : packet);
      // The first host pose is published after terrain generation.
      if (first && match.role === 'guest') setHostReady(true);
      first = false;
    });
  }, [send, match]);

  const lookGesture = usePanGesture({
    minDistance: 1,
    maxPointers: 2,
    onUpdate: (event) => {
      'worklet';
      if (cameraInput) {
        cameraInput.x.setDirty(cameraInput.x.getDirty() - event.changeX);
        cameraInput.y.setDirty(cameraInput.y.getDirty() - event.changeY);
      } else send?.(look, -event.changeX, -event.changeY);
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
      send?.(placeBlock, placeAction !== 'Place');
    },
  });

  // Keep mining on its own recognizer so a joystick drag cannot claim the press.
  const [breaking, setBreaking] = useState(false);
  const breakGesture = usePanGesture({
    simultaneousWith: [moveGesture, lookGesture],
    minDistance: 0,
    maxPointers: 1,
    shouldCancelWhenOutside: true,
    onTouchesDown: () => {
      'worklet';
      send?.(beginBreaking);
      scheduleOnRN(setBreaking, true);
    },
    onFinalize: () => {
      'worklet';
      send?.(endBreaking);
      scheduleOnRN(setBreaking, false);
    },
  });

  const [attacking, setAttacking] = useState(false);
  const attackGesture = usePanGesture({
    simultaneousWith: [moveGesture, lookGesture],
    minDistance: 0,
    maxPointers: 1,
    shouldCancelWhenOutside: true,
    onTouchesDown: () => {
      'worklet';
      send?.(beginAttacking);
      scheduleOnRN(setAttacking, true);
    },
    onFinalize: () => {
      'worklet';
      send?.(endAttacking);
      scheduleOnRN(setAttacking, false);
    },
  });

  const releaseActions = useCallback(() => {
    send?.(endBreaking);
    send?.(endAttacking);
    setBreaking(false);
    setAttacking(false);
  }, [send]);

  const persistPlayer = useCallback(async () => {
    if (!scene) return;
    try {
      const { pose, animals } = await scene.run(readPlayerPose);
      const previous = lastSaved.current;
      if (
        lastAnimals.current === animals &&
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
      if (!guest && animals !== undefined) await savePlayerPose(world.id, pose, animals);
      lastAnimals.current = animals;
      lastSaved.current = pose;
      setSaveError('');
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'Could not save your position.');
    }
  }, [scene, world.id, guest]);

  useEffect(() => {
    if (!scene) return;
    if (ready && lastAnimals.current === undefined) void persistPlayer();
    const interval = setInterval(() => void persistPlayer(), PLAYER_SAVE_INTERVAL_MS);
    // Pause, exit and background save before the scene worker is disposed.
    return () => clearInterval(interval);
  }, [persistPlayer, scene, ready]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'inactive' || state === 'background') {
        releaseActions();
        void persistPlayer();
      }
    });
    return () => subscription.remove();
  }, [persistPlayer, releaseActions]);

  async function pauseGame() {
    releaseActions();
    await persistPlayer();
    send?.(movement, 0, 0);
    send?.(flyVertical, 0);
    setPaused(true);
  }

  async function exitGame() {
    await persistPlayer();
    setPaused(false);
    onBack();
  }

  function equipResource(block: BlockId) {
    send?.(chooseBlock, block);
    setSelectedBlock(block);
  }

  function selectResource(block: BlockId) {
    equipResource(block);
    setGallery(false);
  }

  function assignFavorite(block: BlockId, slot: number) {
    const next = [...favorites];
    const existing = next.indexOf(block);
    if (existing >= 0) next[existing] = next[slot];
    next[slot] = block;
    setFavorites(next);
    if (!guest)
      void saveFavorites(world.id, next).catch(() => setSaveError('Could not save favorites.'));
    equipResource(block);
  }

  return (
    <>
      <StatusBar hidden />
      <View style={styles.screen}>
        <GestureDetector gesture={lookGesture}>
          <Canvas {...canvas} style={styles.canvas} />
        </GestureDetector>

        {match && <PlayerNames match={match} ref={updateTags} />}
        <View pointerEvents="none" style={styles.crosshair}>
          <View style={styles.crosshairHorizontal} />
          <View style={styles.crosshairVertical} />
        </View>

        <SafeAreaView pointerEvents="box-none" style={styles.hud}>
          <View style={styles.topBar}>
            <View style={styles.worldBadge}>
              <View style={styles.liveDot} />
              <Text numberOfLines={1} style={styles.worldTitle}>
                {match ? match.names[match.playerId] : world.name}
              </Text>
              <Text style={styles.modeLabel}>
                {match ? (guest ? 'GUEST' : 'HOST') : 'CREATIVE'}
              </Text>
            </View>
            {match && (
              <PlayerCount
                match={match}
                onOpen={() => {
                  send?.(movement, 0, 0);
                  send?.(flyVertical, 0);
                  releaseActions();
                }}
              />
            )}
            <Coordinates initial={world} ref={updateCoordinates} />
            <Pressable
              accessibilityRole="button"
              onPress={() => void pauseGame()}
              style={[styles.hudControl, styles.squareControl]}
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open resources"
                onPress={() => {
                  send?.(movement, 0, 0);
                  send?.(flyVertical, 0);
                  releaseActions();
                  setGallery(true);
                }}
                style={styles.resources}
              >
                <ResourceIcon block={selectedBlock} size={21} />
                <Text style={styles.resourceName}>{BLOCK_NAMES[selectedBlock]}</Text>
                <Text style={styles.gridIcon}>▦ Resources</Text>
              </Pressable>
              <View style={styles.hotbar}>
                {favorites.map((block, index) => {
                  const selected = block === selectedBlock;
                  return (
                    <Pressable
                      key={block}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`Select ${BLOCK_NAMES[block]}`}
                      onPress={() => selectResource(block)}
                      style={[styles.hotbarSlot, selected && styles.hotbarSelected]}
                    >
                      <ResourceIcon block={block} size={22} />
                      <Text style={[styles.slotIndex, selected && styles.slotIndexSelected]}>
                        {index + 1}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={[styles.rightControls, { marginRight: -actionEdgeOffset }]}>
              <View style={styles.blockActions}>
                <GestureDetector gesture={attackGesture}>
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel="Attack"
                    onAccessibilityTap={() => {
                      send?.(beginAttacking);
                      send?.(endAttacking);
                    }}
                    style={[
                      styles.actionButton,
                      styles.attackButton,
                      attacking && styles.actionPressed,
                    ]}
                  >
                    <Image source={require('../assets/attack.png')} style={styles.attackIcon} />
                    <Text style={[styles.actionCaption, styles.attackCaption]}>ATTACK</Text>
                  </View>
                </GestureDetector>
                <GestureDetector gesture={jumpGesture}>
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel="Jump"
                    onAccessibilityTap={() => send?.(jump)}
                    style={styles.actionButton}
                  >
                    <Text style={[styles.actionLabel, styles.actionLabelSmall]}>＋</Text>
                    <Text style={styles.actionCaption}>JUMP</Text>
                  </View>
                </GestureDetector>
              </View>
              <View style={styles.blockActions}>
                <GestureDetector gesture={breakGesture}>
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel="Break"
                    onAccessibilityTap={() => {
                      send?.(beginBreaking);
                      send?.(endBreaking);
                    }}
                    style={[
                      styles.actionButton,
                      styles.actionButtonAccent,
                      breaking && styles.actionPressed,
                    ]}
                  >
                    <Text style={styles.actionLabel}>▧</Text>
                    <Text style={styles.actionCaption}>BREAK</Text>
                  </View>
                </GestureDetector>
                <GestureDetector gesture={placeGesture}>
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={placeAction}
                    onAccessibilityTap={() => send?.(placeBlock, placeAction !== 'Place')}
                    style={styles.actionButton}
                  >
                    <Text style={styles.actionLabel}>
                      {placeAction === 'Place' ? '▦' : placeAction === 'Open' ? '↔' : '→←'}
                    </Text>
                    <Text style={styles.actionCaption}>{placeAction.toUpperCase()}</Text>
                  </View>
                </GestureDetector>
              </View>
            </View>
          </View>
        </SafeAreaView>

        {!ready && !error && (
          <View style={styles.worldCover} accessibilityViewIsModal>
            <LoadingCabin />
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

        {gallery && (
          <ResourceGallery
            favorites={favorites}
            selected={selectedBlock}
            onSelect={selectResource}
            onAssign={assignFavorite}
            onClose={() => setGallery(false)}
          />
        )}
        {paused && !error ? (
          <View style={styles.pauseOverlay}>
            <View style={styles.pauseCard}>
              <Text style={styles.pauseKicker}>{match ? 'MULTIPLAYER' : 'GAME PAUSED'}</Text>
              <Text style={styles.pauseTitle}>{world.name}</Text>
              <Text style={styles.pauseDescription}>
                {guest
                  ? 'Changes are saved on the host’s device.'
                  : match
                    ? 'The world keeps running. Leaving ends the session.'
                    : 'Your world is saved automatically on this device.'}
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
    marginRight: 'auto',
    flexShrink: 1,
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
  tagAnchor: {
    position: 'absolute',
    width: 160,
    marginLeft: -80,
    marginTop: -23,
    alignItems: 'center',
  },
  playerMarker: {
    width: 9,
    height: 9,
    marginTop: 9,
    backgroundColor: '#c1f782',
    borderColor: '#071b1d',
    borderWidth: 2,
    transform: [{ rotate: '45deg' }],
  },
  tagText: {
    color: '#fffce9',
    fontSize: 12,
    fontWeight: '800',
    backgroundColor: '#071b1de0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
    overflow: 'hidden',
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
  hudControl: {
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    backgroundColor: 'rgba(17,23,28,0.74)',
    borderWidth: 1,
    borderColor: 'rgba(229,235,224,0.28)',
  },
  squareControl: { width: 44 },
  planetIcon: { width: 24, height: 24 },
  coordsText: {
    color: '#e3ead8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  rosterShade: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000a',
  },
  rosterCard: {
    width: '86%',
    maxWidth: 460,
    maxHeight: '96%',
    paddingHorizontal: 14,
    paddingBottom: 12,
    paddingTop: 4,
    gap: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#395254',
    backgroundColor: '#0c2124',
  },
  rosterHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rosterTitle: { fontSize: 23, fontWeight: '800', color: '#fffce9' },
  closePlayers: {
    width: 44,
    height: 44,
    marginLeft: 'auto',
    justifyContent: 'center',
    alignItems: 'center',
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    gap: 12,
    backgroundColor: '#1b3438',
    borderRadius: 10,
  },
  skinName: { fontSize: 13, color: '#b2cacc' },
  hostBadge: {
    fontWeight: '800',
    fontSize: 11,
    letterSpacing: 1,
    color: '#bef47b',
    backgroundColor: '#294b39',
    padding: 6,
    borderRadius: 6,
  },
  playerCount: { flexDirection: 'row', gap: 7 },
  countText: { fontVariant: ['tabular-nums'], fontSize: 16, fontWeight: '800', color: '#fffce9' },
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
    // Keep 6 points of clearance in addition to the native safe-area insets.
    marginHorizontal: -12,
    gap: 6,
  },
  leftControls: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, minWidth: 164 },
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
  resources: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#142024ed',
    borderColor: '#acbcab',
    borderWidth: 1,
    borderRadius: 8,
    marginBottom: 5,
    paddingHorizontal: 10,
    height: 38,
  },
  resourceName: { color: '#fffce8', fontSize: 12, fontWeight: '700' },
  gridIcon: { color: '#bef47b', fontSize: 12, fontWeight: '700' },
  hotbar: {
    width: '100%',
    maxWidth: 364,
    flexDirection: 'row',
    justifyContent: 'center',
    padding: 4,
    backgroundColor: 'rgba(20,23,25,0.76)',
    borderWidth: 2,
    borderColor: 'rgba(229,235,224,0.64)',
  },
  hotbarSlot: {
    width: '12.5%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(65,70,64,0.52)',
  },
  hotbarSelected: {
    borderWidth: 2,
    borderColor: '#fff7bf',
    backgroundColor: 'rgba(144,147,116,0.66)',
    transform: [{ scale: 1.08 }],
  },
  slotIndex: {
    position: 'absolute',
    left: 2,
    top: 1,
    color: '#cdd2c6',
    fontSize: 7,
    fontWeight: '800',
  },
  slotIndexSelected: { color: '#fff7bf' },
  blockActions: { gap: 12 },
  rightControls: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    gap: 12,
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
  attackButton: {
    borderColor: '#ff9b87',
    backgroundColor: 'rgba(76,29,27,0.86)',
  },
  attackIcon: { width: 24, height: 24 },
  attackCaption: { color: '#ffe1d9' },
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
