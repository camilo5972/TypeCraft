import { previews } from './skinPreviews.ts';
import { cleanNickname, skinNames, type Skin } from './game/multiplayer.ts';
import { Multiplayer, type MultiplayerProps } from './Multiplayer.tsx';
import { Credits } from './Credits.tsx';
import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  useWindowDimensions,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFonts } from 'expo-font';
import { SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk/700Bold';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  createWorld,
  loadProfile,
  saveProfile as persistProfile,
  deleteWorld,
  initializeWorldDatabase,
  listWorlds,
  markWorldPlayed,
  MAX_WORLDS,
  type WorldRecord,
} from './storage/worldDatabase.ts';

import type { WorldBase } from './domain/terrain.ts';

import { templates } from './worldTemplates.ts';

function makeSeed() {
  return Math.floor(Math.random() * 0x7fffffff);
}

SplashScreen.setOptions({ fade: true, duration: 240 });
void SplashScreen.preventAutoHideAsync();
let launchPending = true;
function revealLibrary() {
  if (!launchPending) return;
  launchPending = false;
  clearTimeout(launchFallback);
  SplashScreen.hide();
}

// Keep the library accessible if a startup resource stalls.
const launchFallback = setTimeout(revealLibrary, 6000);

export function WorldsScreen({
  onOpen,
  onPlay,
  onDisconnect,
  incoming,
  consumeInvite,
}: MultiplayerProps & { onOpen: (world: WorldRecord) => void }) {
  const [skin, setSkin] = useState<Skin>('miner');
  const [choice, setChoice] = useState<Skin>('miner');
  const [nickname, setNickname] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let mounted = true;
    void loadProfile()
      .then((value) => {
        if (mounted) {
          setNickname(value.nickname);
          setSkin(value.skin);
        }
      })
      .catch(() => {
        if (mounted) Alert.alert('Could not load profile');
      });
    return () => {
      mounted = false;
    };
  }, []);
  async function saveProfile() {
    if (saving || draft === null) return;
    const value = cleanNickname(draft);
    if (draft.trim() && !value) return;
    setSaving(true);
    try {
      await persistProfile(value, choice);
      setSkin(choice);
      setNickname(value);
      setDraft(null);
    } catch {
      Alert.alert('Could not save profile', 'Please try again.');
    } finally {
      setSaving(false);
    }
  }
  const [worlds, setWorlds] = useState<WorldRecord[]>([]);
  const [base, setBase] = useState<WorldBase>('hills');
  const [name, setName] = useState('');
  const [composerVisible, setComposerVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function reload() {
    await initializeWorldDatabase();
    setWorlds(await listWorlds());
  }

  useEffect(() => {
    let mounted = true;
    void initializeWorldDatabase()
      .then(listWorlds)
      .then((items) => {
        if (mounted) setWorlds(items);
      })
      .catch((cause: unknown) => {
        if (mounted)
          setError(cause instanceof Error ? cause.message : 'Could not open the local database.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleCreate() {
    if (busy || worlds.length >= MAX_WORLDS) return;
    setBusy(true);
    setError('');
    try {
      const world = await createWorld(name, makeSeed(), base);
      setName('');
      setComposerVisible(false);
      setWorlds(await listWorlds());
      onOpen(world);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the world.');
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(world: WorldRecord) {
    Alert.alert(
      'Delete World',
      `“${world.name}” and its saved builds will be deleted. This action cannot be undone.\n\nSeed ${world.seed}`,
      [
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteWorld(world.id)
              .then(reload)
              .catch((cause: unknown) =>
                setError(cause instanceof Error ? cause.message : 'Could not delete the world.'),
              );
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }

  async function handleOpen(world: WorldRecord) {
    try {
      await markWorldPlayed(world.id);
      onOpen(world);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open the world.');
    }
  }

  const [inline, setInline] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android' || !composerVisible) return;
    const show = Keyboard.addListener('keyboardDidShow', () => setInline(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setInline(false));
    return () => {
      show.remove();
      hide.remove();
      setInline(false);
    };
  }, [composerVisible]);
  const [loaded, fontError] = useFonts({ SpaceGrotesk_700Bold });
  const [artReady, setArtReady] = useState(false);
  useEffect(() => {
    if (!loading && artReady && (loaded || fontError)) revealLibrary();
  }, [loading, artReady, loaded, fontError]);
  const heading = loaded ? styles.display : styles.fallback;
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const compact = height < 355 || width < 755;
  const full = worlds.length >= MAX_WORLDS;
  const empty = !loading && worlds.length === 0;

  const dense = compact || worlds.length > 2;
  const coverPadding = Math.max(insets.left + 8, compact ? 14 : 32);
  const coverWidth = Math.max(Math.round(width * 0.32), 2 * coverPadding + 128);
  const [profileWidth, setProfileWidth] = useState(0);
  const profileInset = Math.max(coverWidth * 0.1, insets.left + 8);
  function deleteButton(world: WorldRecord) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'Delete world ' + world.name}
        accessibilityHint="Opens a confirmation dialog"
        onPress={() => confirmDelete(world)}
        style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
      >
        <View pointerEvents="none" style={styles.bin}>
          <View style={styles.binHandle} />
          <View style={styles.binLid} />
          <View style={styles.binBody}>
            <View style={styles.binSlot} />
            <View style={styles.binSlot} />
          </View>
        </View>
      </Pressable>
    );
  }
  function play(world: WorldRecord, featured = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={(world.hasStarted ? 'Continue in ' : 'Play in ') + world.name}
        onPress={() => void handleOpen(world)}
        style={({ pressed }) => [
          styles.button,
          featured ? [styles.primary, styles.continue] : styles.play,
          pressed && styles.pressed,
        ]}
      >
        <View style={[styles.triangle, featured && styles.darkTriangle]} />
        {featured && (
          <Text style={[heading, styles.label, styles.dark]}>
            {world.hasStarted ? 'Continue' : 'Play'}
          </Text>
        )}
      </Pressable>
    );
  }
  return (
    <View style={styles.page}>
      <View style={[styles.art, { width: coverWidth }]}>
        <Image
          source={require('../assets/valley.png')}
          style={styles.coverImage}
          resizeMode="cover"
          fadeDuration={0}
          accessible={false}
          onLoadEnd={() => setArtReady(true)}
        />
        <View
          style={[
            styles.coverControls,
            {
              paddingHorizontal: coverPadding,
              paddingTop: Math.max(insets.top + 4, compact ? 14 : 26),
              paddingBottom: Math.max(insets.bottom, compact ? 10 : 24),
            },
          ]}
        >
          <Text style={[heading, styles.brand]} numberOfLines={1} adjustsFontSizeToFit>
            TypeCraft
          </Text>
          <View style={{ flex: 1 }} />
          <View
            style={{
              marginHorizontal: -coverPadding,
              paddingLeft: profileInset,
              paddingRight: coverWidth * 0.1,
              alignItems: 'flex-start',
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit nickname and skin"
              onLayout={({ nativeEvent }) => setProfileWidth(nativeEvent.layout.width)}
              style={[
                styles.profile,
                { left: Math.max(0, (coverWidth - profileWidth) / 2 - profileInset) },
              ]}
              onPress={() => {
                setChoice(skin);
                setDraft(nickname);
              }}
            >
              <Image source={previews[skin]} style={{ width: 20, height: 32 }} />
              <Text style={[heading, styles.nickname]}>{nickname || 'Set nickname'}</Text>
              <Text style={styles.pencil}>✎</Text>
            </Pressable>
          </View>
          <Multiplayer
            nickname={nickname}
            skin={skin}
            worlds={worlds}
            incoming={incoming}
            consumeInvite={consumeInvite}
            onPlay={onPlay}
            onDisconnect={onDisconnect}
          />
          <Credits />
        </View>
      </View>
      <View
        style={[
          styles.panel,
          {
            paddingLeft: compact ? 12 : 26,
            paddingRight: Math.max(insets.right + 8, compact ? 14 : 38),
            paddingTop: Math.max(insets.top + 4, dense ? 12 : 32),
            paddingBottom: Math.max(insets.bottom, 12),
            gap: dense ? 10 : 20,
          },
        ]}
      >
        <View style={styles.header}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[heading, styles.title]}
          >
            Your Worlds
          </Text>
          {!loading && (
            <Text style={styles.counter}>
              {worlds.length} / {MAX_WORLDS} saved
            </Text>
          )}
        </View>
        {!!error && !composerVisible && <Text style={styles.error}>{error}</Text>}
        {loading ? (
          <ActivityIndicator style={styles.center} color="#bded78" />
        ) : (
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: dense ? 6 : 10 }}>
            {empty && (
              <View style={styles.center}>
                <Text style={[heading, styles.name]}>Your adventure starts here</Text>
                <Text style={styles.meta}>Build at your own pace in Creative Mode.</Text>
              </View>
            )}
            {worlds.map((world, index) => {
              const featured = index === 0;
              const template = templates[world.base ?? 'hills'];
              return (
                <View
                  style={[styles.card, featured && styles.featured, dense && styles.denseCard]}
                  key={world.id}
                >
                  <Image style={[styles.icon, dense && styles.smallIcon]} source={template.icon} />
                  <View style={styles.details}>
                    {featured && (
                      <Text style={styles.badge}>
                        {world.hasStarted ? 'LAST PLAYED' : 'NEW WORLD'}
                      </Text>
                    )}
                    <Text numberOfLines={1} style={[heading, styles.worldName]}>
                      {world.name}
                    </Text>
                    <Text style={styles.meta}>{template.name} · 256 × 256</Text>
                  </View>
                  {play(world, featured)}
                  {deleteButton(world)}
                </View>
              );
            })}
            {full ? (
              <Text style={styles.meta}>All slots are full. Delete a world to create another.</Text>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setError('');
                  setBase('hills');
                  setComposerVisible(true);
                }}
                style={({ pressed }) => [
                  styles.button,
                  !dense && { marginTop: 8 },
                  empty && styles.primary,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[heading, styles.label, empty && styles.dark]}>
                  ＋ {empty ? 'Create My First World' : 'Create World'}
                </Text>
              </Pressable>
            )}
            {!full && <Text style={styles.meta}>Saved locally · Play offline</Text>}
          </ScrollView>
        )}
      </View>
      <Modal
        transparent
        visible={draft !== null}
        supportedOrientations={['landscape']}
        onRequestClose={() => {
          if (!saving) setDraft(null);
        }}
      >
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.dialogArea} keyboardShouldPersistTaps="handled">
            <View style={styles.dialog}>
              <Text style={[heading, styles.name]}>Player profile</Text>
              <Text style={styles.meta}>Your nickname and skin are visible to other players.</Text>
              <TextInput
                style={styles.input}
                value={draft ?? ''}
                placeholder="Nickname"
                placeholderTextColor="#a1b5b7"
                accessibilityLabel="Nickname"
                autoCorrect={false}
                autoCapitalize="none"
                maxLength={16}
                editable={!saving}
                onChangeText={setDraft}
                onSubmitEditing={() => void saveProfile()}
              />
              <View style={styles.row}>
                {(Object.keys(skinNames) as Skin[]).map((id) => (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: choice === id }}
                    accessibilityLabel={skinNames[id]}
                    disabled={saving}
                    onPress={() => {
                      Keyboard.dismiss();
                      setChoice(id);
                    }}
                    style={[styles.skinCard, choice === id && styles.selectedTemplate]}
                  >
                    <Image source={previews[id]} style={{ width: 50, height: 80 }} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[heading, styles.skinLabel, choice === id && { color: '#bef47b' }]}
                    >
                      {skinNames[id]}
                    </Text>
                    {choice === id && <Text style={styles.check}>✓</Text>}
                  </Pressable>
                ))}
              </View>
              {!!draft?.trim() && !cleanNickname(draft) && (
                <Text style={styles.error}>
                  Start with a letter or number. Only spaces, dots, underscores and hyphens are also
                  allowed.
                </Text>
              )}
              <View style={styles.row}>
                <Pressable
                  style={[styles.button, styles.primary, { flex: 1 }]}
                  disabled={saving || (!!draft?.trim() && !cleanNickname(draft))}
                  onPress={() => void saveProfile()}
                >
                  <Text style={[styles.label, styles.dark]}>Save</Text>
                </Pressable>
                <Pressable
                  style={[styles.button, { flex: 1 }]}
                  disabled={saving}
                  onPress={() => setDraft(null)}
                >
                  <Text style={styles.label}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      <Modal
        visible={composerVisible}
        transparent
        animationType="fade"
        supportedOrientations={['landscape', 'landscape-left', 'landscape-right']}
        onRequestClose={() => {
          if (!busy) {
            setError('');
            setName('');
            setComposerVisible(false);
          }
        }}
      >
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.dialogArea, inline && { justifyContent: 'flex-start' }]}
          >
            <View
              style={[
                styles.dialog,
                inline && { maxWidth: 650, flexDirection: 'row', alignItems: 'center' },
              ]}
            >
              {!inline && <Text style={[heading, styles.name]}>Create World</Text>}
              <TextInput
                accessibilityLabel="World name"
                value={name}
                autoCorrect={false}
                disableFullscreenUI
                onChangeText={setName}
                placeholder="World name"
                placeholderTextColor="#a6b7b8"
                maxLength={24}
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
                style={[styles.input, inline && { flex: 1 }]}
              />
              {inline ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Change world type, ${templates[base].name}`}
                  onPress={() => Keyboard.dismiss()}
                  style={styles.button}
                >
                  <Text style={styles.typeLabel}>{templates[base].name} ▾</Text>
                </Pressable>
              ) : (
                <View
                  accessibilityRole="radiogroup"
                  accessibilityLabel="World type"
                  style={styles.selector}
                >
                  <Text style={[heading, styles.typeLabel]}>World type</Text>
                  <View style={styles.row}>
                    {(['hills', 'dungeons'] as const).map((id) => {
                      const template = templates[id];
                      const selected = base === id;
                      return (
                        <Pressable
                          key={id}
                          disabled={busy}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: selected }}
                          accessibilityLabel={template.name}
                          accessibilityHint={template.detail}
                          onPress={() => setBase(id)}
                          style={[styles.template, selected && styles.selectedTemplate]}
                        >
                          <View style={styles.templateHeader}>
                            <Image source={template.icon} style={styles.templateIcon} />
                            <View style={[styles.radio, selected && styles.checked]}>
                              {selected && <View style={styles.dot} />}
                            </View>
                          </View>
                          <Text style={[heading, styles.typeLabel]}>{template.name}</Text>
                          <Text style={styles.description}>{template.detail}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <View style={[styles.row, inline && { width: 270 }]}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={[styles.button, styles.primary, styles.details]}
                  onPress={() => void handleCreate()}
                >
                  {busy ? (
                    <ActivityIndicator color="#152513" />
                  ) : (
                    <Text style={[heading, styles.label, styles.dark]}>Create & Play</Text>
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={[styles.button, styles.details]}
                  onPress={() => {
                    setError('');
                    setName('');
                    setComposerVisible(false);
                  }}
                >
                  <Text style={[heading, styles.label]}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
const styles = StyleSheet.create({
  display: { fontFamily: 'SpaceGrotesk_700Bold' },
  fallback: { fontWeight: '700' },
  page: { flex: 1, flexDirection: 'row', backgroundColor: '#0c1c1e' },
  art: { overflow: 'hidden', backgroundColor: '#051719' },
  coverImage: {
    width: '100%',
    height: '100%',
    borderTopRightRadius: 12,
    borderBottomRightRadius: 12,
  },
  coverControls: {
    gap: 8,
    ...StyleSheet.absoluteFill,
    backgroundImage:
      'linear-gradient(180deg, rgba(2,18,24,0.68) 0%, rgba(2,18,24,0) 30%, rgba(2,18,24,0) 44%, rgba(3,22,26,0.85) 78%, rgba(3,22,26,1) 100%)',
  },
  skinCard: {
    flex: 1,
    padding: 6,
    alignItems: 'center',
    gap: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#486063',
    backgroundColor: '#102326',
  },
  skinLabel: { color: '#fffce9', fontSize: 13 },
  check: { position: 'absolute', right: 7, top: 4, color: '#bef47b', fontWeight: '800' },
  profile: {
    maxWidth: '100%',
    paddingVertical: 6,
    flexDirection: 'row',
    gap: 5,
    backgroundColor: '#071b1ddb',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 10,
  },
  pencil: { color: '#bef47b', fontSize: 14 },
  nickname: { textAlign: 'center', flexShrink: 1, fontSize: 14, color: '#bef47b' },
  brand: {
    textAlign: 'center',
    fontSize: 24,
    letterSpacing: -1,
    color: '#fffce9',
    textShadowColor: '#001',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  badge: { color: '#bff683', fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  continue: {
    minWidth: 110,
    paddingHorizontal: 8,
    borderBottomWidth: 3,
    borderBottomColor: '#91cb5b',
  },
  panel: { flex: 1 },
  title: { flex: 1, color: '#fffce9', fontSize: 26, letterSpacing: -0.8 },
  featured: { backgroundColor: '#203831', borderColor: '#547950' },
  denseCard: { paddingVertical: 4, paddingLeft: 8, paddingRight: 4, gap: 6 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  counter: { fontSize: 15, color: '#fffce9' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#192e31',
    borderWidth: 1,
    borderColor: '#2c4346',
  },
  play: { width: 44 },
  worldName: { fontSize: 17, color: '#fffce9' },
  row: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: 44, height: 44 },
  smallIcon: { width: 36, height: 36 },
  details: { flex: 1, gap: 2 },
  name: { fontSize: 19, letterSpacing: -0.5, color: '#fffef4' },
  meta: { fontSize: 13, color: '#c1d1d0', lineHeight: 18 },
  deleteButton: { height: 44, width: 44, alignItems: 'center', justifyContent: 'center' },
  bin: { alignItems: 'center' },
  binHandle: { width: 8, height: 3, borderWidth: 2, borderBottomWidth: 0, borderColor: '#ffb2a5' },
  binLid: { width: 20, height: 2, backgroundColor: '#ffb2a5' },
  binBody: {
    width: 16,
    height: 14,
    marginTop: 1,
    borderWidth: 2,
    borderTopWidth: 0,
    borderColor: '#ffb2a5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  binSlot: { width: 2, height: 8, backgroundColor: '#ffb2a5' },
  button: {
    minHeight: 44,
    paddingVertical: 8,
    flexDirection: 'row',
    gap: 9,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#506268',
    backgroundColor: '#1a272d',
  },
  primary: { backgroundColor: '#bef47b', borderColor: '#bef47b' },
  label: { fontSize: 16, color: '#f0f6ee' },
  dark: { color: '#152513' },
  triangle: {
    borderLeftWidth: 10,
    borderTopWidth: 7,
    borderBottomWidth: 7,
    borderColor: 'transparent',
    borderLeftColor: '#eef6eb',
  },
  darkTriangle: { borderLeftColor: '#152513' },
  pressed: { opacity: 0.68 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  overlay: { flex: 1, backgroundColor: '#030a10bb' },
  dialogArea: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 6 },
  dialog: {
    width: '100%',
    maxWidth: 440,
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: '#1e2c31',
    borderRadius: 16,
  },
  selector: { gap: 6, marginBottom: 3 },
  template: {
    flex: 1,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#132026',
    borderWidth: 1.5,
    borderColor: '#46595f',
    gap: 3,
  },
  selectedTemplate: { backgroundColor: '#2b4034', borderColor: '#bef47b' },
  templateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  templateIcon: { width: 34, height: 34 },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#86989b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { borderColor: '#bef47b' },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#bef47b' },
  typeLabel: { fontSize: 15, color: '#fafaf1' },
  description: { fontSize: 12, color: '#c2d2d2' },
  input: {
    minHeight: 48,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#769384',
    backgroundColor: '#111c21',
    paddingHorizontal: 14,
    fontSize: 16,
    color: 'white',
  },
  error: { color: '#ffb8a7', fontSize: 14 },
});
