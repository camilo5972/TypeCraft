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
  deleteWorld,
  initializeWorldDatabase,
  listWorlds,
  markWorldPlayed,
  MAX_WORLDS,
  type WorldRecord,
} from './storage/worldDatabase.ts';

const icons = [
  require('../assets/blocks/1.png'),
  require('../assets/blocks/5.png'),
  require('../assets/blocks/7.png'),
  require('../assets/blocks/3.png'),
  require('../assets/blocks/4.png'),
  require('../assets/blocks/6.png'),
];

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

export function WorldsScreen({ onOpen }: { onOpen: (world: WorldRecord) => void }) {
  const [worlds, setWorlds] = useState<WorldRecord[]>([]);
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
      const world = await createWorld(name, makeSeed());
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
      `“${world.name}” and its saved builds will be deleted. This action cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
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

  return (
    <View style={styles.page}>
      <View
        style={[
          styles.art,
          {
            width: Math.round(width * (compact ? 0.37 : 0.43)),
          },
        ]}
        accessible={false}
      >
        <Image
          source={require('../assets/valley.png')}
          style={[
            StyleSheet.absoluteFill,
            {
              width: '100%',
              height: '100%',
              borderTopRightRadius: 12,
              borderBottomRightRadius: 12,
            },
          ]}
          resizeMode="cover"
          fadeDuration={0}
          accessible={false}
          onLoadEnd={() => setArtReady(true)}
        />
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[
            heading,
            styles.brand,
            { marginLeft: insets.left + 16, marginBottom: insets.bottom + 18 },
          ]}
        >
          TypeCraft
        </Text>
      </View>
      <View
        style={[
          styles.panel,
          {
            paddingRight: insets.right + (compact ? 12 : 24),
            paddingLeft: compact ? 14 : 24,
            paddingTop: insets.top + (compact ? 12 : 24),
            paddingBottom: insets.bottom + 12,
          },
        ]}
      >
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[heading, styles.title]}>
            Your Worlds
          </Text>
          {!loading && (
            <View
              style={styles.capacity}
              accessible
              accessibilityLabel={worlds.length + ' of ' + MAX_WORLDS + ' worlds'}
            >
              <Text style={styles.counter}>
                {worlds.length} / {MAX_WORLDS}
              </Text>
              <View style={styles.meter}>
                {Array.from({ length: MAX_WORLDS }, (_, i) => (
                  <View key={i} style={[styles.tick, i < worlds.length && styles.used]} />
                ))}
              </View>
            </View>
          )}
        </View>
        {error && !composerVisible ? <Text style={styles.error}>{error}</Text> : null}
        {loading ? (
          <ActivityIndicator style={styles.center} color="#bded78" />
        ) : empty ? (
          <View style={styles.center}>
            {!compact && <Image source={icons[0]} style={styles.icon} />}
            <Text style={[heading, styles.name]}>Your adventure starts here</Text>
            <Text style={styles.meta}>Build at your own pace in Creative Mode.</Text>
          </View>
        ) : (
          <ScrollView style={styles.list} contentContainerStyle={styles.rows}>
            {worlds.map((world, i) => (
              <View key={world.id} style={[styles.card, compact && { padding: 8, gap: 6 }]}>
                <View style={styles.row}>
                  <Image style={styles.icon} source={icons[Math.abs(world.seed) % icons.length]} />
                  <View style={styles.details}>
                    <Text numberOfLines={1} style={[heading, styles.name]}>
                      {world.name}
                    </Text>
                    <Text style={styles.meta}>Creative · 256 × 256</Text>
                    <Text selectable style={styles.seed}>
                      Seed {world.seed}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={'Options for ' + world.name}
                    onPress={() =>
                      Alert.alert(world.name, 'Seed ' + world.seed, [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete World',
                          style: 'destructive',
                          onPress: () => confirmDelete(world),
                        },
                      ])
                    }
                    style={({ pressed }) => [styles.more, pressed && styles.pressed]}
                  >
                    <Text style={styles.dots}>•••</Text>
                  </Pressable>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={(world.hasStarted ? 'Continue in ' : 'Play in ') + world.name}
                  onPress={() => void handleOpen(world)}
                  style={({ pressed }) => [
                    styles.button,
                    i === 0 && styles.primary,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[styles.triangle, i === 0 && styles.darkTriangle]} />
                  <Text style={[heading, styles.label, i === 0 && styles.dark]}>
                    {world.hasStarted ? 'Continue' : 'Play'}
                  </Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
        {!loading &&
          (full ? (
            <Text style={styles.meta}>To create another world, delete one using •••.</Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setError('');
                setComposerVisible(true);
              }}
              style={({ pressed }) => [
                styles.button,
                empty && styles.primary,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[heading, styles.label, empty && styles.dark]}>
                ＋ {empty ? 'Create My First World' : 'Create World'}
              </Text>
            </Pressable>
          ))}
        {!compact && <Text style={styles.footer}>Saved locally · Play offline</Text>}
      </View>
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
                onSubmitEditing={() => void handleCreate()}
                style={[styles.input, inline && { flex: 1 }]}
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <View style={[styles.row, inline && { width: 270 }]}>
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
  page: { flex: 1, flexDirection: 'row', backgroundColor: '#10191e' },
  art: { alignSelf: 'stretch', justifyContent: 'flex-end' },
  brand: {
    marginRight: 12,
    fontSize: 36,
    letterSpacing: -1.5,
    color: '#fffce8',
    textShadowColor: '#06151a',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 2 },
  },
  panel: { flex: 1, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  title: { color: '#fafaf1', fontSize: 27, letterSpacing: -1 },
  capacity: { gap: 5, alignItems: 'flex-end' },
  counter: { fontWeight: '600', fontSize: 13, color: '#d3dfda', fontVariant: ['tabular-nums'] },
  meter: { flexDirection: 'row', gap: 3 },
  tick: { width: 10, height: 4, borderRadius: 1, backgroundColor: '#415057' },
  used: { backgroundColor: '#c1f478' },
  list: { flex: 1 },
  rows: { gap: 12, paddingBottom: 6 },
  card: {
    padding: 12,
    gap: 12,
    backgroundColor: '#1e2c31',
    borderRadius: 16,
    borderColor: '#34464b',
    borderWidth: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 50, height: 50 },
  details: { flex: 1, gap: 2 },
  name: { fontSize: 19, letterSpacing: -0.5, color: '#fffef4' },
  meta: { fontSize: 13, color: '#c1d1d0', lineHeight: 18 },
  seed: { fontSize: 12, color: '#a6bcbd', fontVariant: ['tabular-nums'] },
  more: { height: 44, width: 44, alignItems: 'center', justifyContent: 'center' },
  dots: { color: '#cbdad7', fontSize: 15, letterSpacing: 1 },
  button: {
    minHeight: 46,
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
  footer: { textAlign: 'center', fontSize: 12, color: '#a1b5b7' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  overlay: { flex: 1, backgroundColor: '#030a10bb' },
  dialogArea: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 6 },
  dialog: {
    width: '100%',
    maxWidth: 390,
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: '#1e2c31',
    borderRadius: 16,
  },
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
