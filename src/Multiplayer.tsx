import React, { useState, useRef, useEffect } from 'react';
import {
  Image,
  useWindowDimensions,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Pressable,
  ScrollView,
  Alert,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { templates } from './worldTemplates.ts';
import { HostInvite, InviteScanner } from './InviteQR.tsx';
import { joinCommand } from './invite.ts';
import { Match, hostCommand } from './Match.ts';
import { listWorldChunks, type WorldRecord } from './storage/worldDatabase.ts';
import { MAX_PLAYERS, type Skin, type SharedWorld } from './game/multiplayer.ts';

export type MultiplayerProps = {
  incoming: string | undefined;
  consumeInvite: () => void;
  onPlay: (game: SharedWorld, match: Match) => void;
  onDisconnect: (match: Match, reason: string) => void;
};
export function Multiplayer({
  worlds,
  nickname,
  skin,
  onPlay,
  onDisconnect,
  incoming,
  consumeInvite,
}: MultiplayerProps & { worlds: WorldRecord[]; nickname: string; skin: Skin }) {
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height - insets.top - insets.bottom < 370;
  const stacked = width - insets.left - insets.right < 560 * fontScale;
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(true);
  const [joining, setJoining] = useState(false);
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState('');
  const [room, setRoom] = useState({ ids: [0], self: 0, names: [nickname || 'Player 1'] });
  const [busy, setBusy] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState('');
  const offer = (!busy && incoming) || scanned;
  const stopScanning = React.useCallback(() => setScanning(false), []);
  const [error, setError] = useState('');
  const pending = useRef<Match | null>(null);
  const attempt = useRef(0);
  function review(value: string) {
    Keyboard.dismiss();
    setScanning(false);
    setOpen(true);
    setJoining(true);
    setError('');
    setScanned(value);
  }
  useEffect(() => {
    if (!incoming) return;
    Keyboard.dismiss();
    if (busy) {
      consumeInvite();
      Alert.alert('Session in progress', 'Cancel this session before opening another invite.');
    }
  }, [incoming, consumeInvite, busy]);
  function cancel() {
    attempt.current++;
    pending.current?.close();
    pending.current = null;
    setRoom({ ids: [0], self: 0, names: [nickname || 'Player 1'] });
    setBusy('');
    setInvite('');
    setError('');
  }
  useEffect(
    () => () => {
      attempt.current++;
      pending.current?.close();
    },
    [],
  );
  function close() {
    cancel();
    consumeInvite();
    setOpen(false);
    setScanning(false);
    setScanned('');
    setCode('');
  }
  async function begin(world?: WorldRecord, invitation = code) {
    if (busy || pending.current) return;
    const command = world ? hostCommand(online) : joinCommand(invitation);
    if (!command) {
      setError('Paste the full TypeCraft invite.');
      return;
    }
    Keyboard.dismiss();
    setScanned('');
    if (!world) {
      consumeInvite();
      setOpen(true);
      setScanning(false);
      setJoining(true);
      setCode(invitation);
    }
    const id = ++attempt.current;
    setBusy(world ? 'Preparing ' + world.name + '…' : 'Connecting directly…');
    setError('');
    try {
      const shared = world ? { world, chunks: await listWorldChunks(world.id) } : undefined;
      if (id !== attempt.current) return;
      let playing = false;
      const match = new Match(shared, {
        nickname,
        skin,
        invite: setInvite,
        lobby: (ids, self, names) => {
          setRoom({ ids, self, names });
          if (self) setBusy('Waiting for the host…');
        },
        syncing: () => {
          setInvite('');
          setBusy('Syncing world…');
        },
        play: (game, session) => {
          playing = true;
          pending.current = null;
          onPlay(game, session);
        },
        error: (reason) => {
          if (playing) onDisconnect(match, reason);
          else if (id === attempt.current) {
            cancel();
            setError(reason);
          }
        },
      });
      pending.current = match;
      await match.start(command);
    } catch {
      if (id === attempt.current) {
        cancel();
        setError('Could not open this world.');
      }
    }
  }
  function tab(label: string, selected: boolean, press: () => void) {
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        onPress={press}
        style={[styles.tab, selected && styles.activeTab]}
      >
        <Text style={[styles.tabText, selected && { color: '#c1f782' }]}>{label}</Text>
      </Pressable>
    );
  }
  const inlineTabs =
    joining && !stacked && fontScale <= 1.2 && !offer && !busy && !invite && !scanning;
  const roleTabs = (
    <View style={[styles.segment, inlineTabs ? styles.inlineTabs : !stacked && { flex: 1 }]}>
      {tab('Host world', !joining, () => {
        Keyboard.dismiss();
        setJoining(false);
        setError('');
      })}
      {tab('Join game', joining, () => {
        setJoining(true);
        setError('');
      })}
    </View>
  );
  const canJoin = !!code.trim();
  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.entry}>
        <Text style={styles.entryText}>Multiplayer</Text>
      </Pressable>
      {(open || !!offer) && (
        <Modal
          transparent
          visible
          supportedOrientations={['landscape']}
          onRequestClose={scanning && !offer ? stopScanning : close}
        >
          <KeyboardAvoidingView
            style={[styles.shade, { paddingLeft: insets.left, paddingRight: insets.right }]}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View
              style={[
                styles.panel,
                !!offer && styles.confirmPanel,
                {
                  maxHeight: Math.min(
                    height * 0.96,
                    height - 2 * Math.max(insets.top, insets.bottom),
                  ),
                  paddingHorizontal: compact ? 14 : 22,
                  paddingVertical: compact ? 8 : 16,
                },
              ]}
            >
              <View style={[styles.header, !!offer && styles.confirmHeader]}>
                {!offer && (
                  <Image
                    source={require('../assets/planet.png')}
                    style={{ width: 34, height: 34 }}
                  />
                )}
                <Text accessibilityRole="header" style={[styles.title, !!offer && styles.question]}>
                  {offer ? 'Join this world?' : 'Multiplayer'}
                </Text>
                {inlineTabs && roleTabs}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={close}
                  style={styles.close}
                >
                  <Text style={{ color: '#c6ddda', fontSize: 24 }}>✕</Text>
                </Pressable>
              </View>
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
              >
                {scanning && !offer ? (
                  <InviteScanner onInvite={review} onBack={stopScanning} />
                ) : offer ? (
                  <>
                    <Text style={[styles.text, styles.confirmText]}>
                      {offer.includes('TC3-online-') ? 'Online' : 'Wi-Fi only'} · Only join a host
                      you trust. Changes are saved on their device.
                    </Text>
                    <View style={styles.row}>
                      <Pressable
                        accessibilityRole="button"
                        style={[styles.primary, { flex: 1 }]}
                        onPress={() => void begin(undefined, offer)}
                      >
                        <Text style={styles.dark}>Join game</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" onPress={close} style={styles.exit}>
                        <Text style={styles.link}>Cancel</Text>
                      </Pressable>
                    </View>
                  </>
                ) : invite ? (
                  <HostInvite
                    code={invite}
                    cancel={cancel}
                    ids={room.ids}
                    names={room.names}
                    start={() => pending.current?.beginGame()}
                  />
                ) : busy ? (
                  <>
                    <Text style={styles.text}>{busy}</Text>
                    {room.self !== 0 && (
                      <>
                        <Text style={styles.prompt}>
                          Lobby · {room.ids.length} / {MAX_PLAYERS}
                        </Text>
                        <Text style={styles.secondary}>
                          {room.ids
                            .map(
                              (id) =>
                                room.names[id] +
                                (id === 0 ? ' (host)' : '') +
                                (id === room.self ? ' (you)' : ''),
                            )
                            .join('  ·  ')}
                        </Text>
                      </>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      onPress={cancel}
                      style={[styles.exit, { alignSelf: 'flex-end' }]}
                    >
                      <Text style={styles.link}>Cancel</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    {!inlineTabs && (
                      <View style={[styles.controls, stacked && { flexDirection: 'column' }]}>
                        {roleTabs}
                        {!joining && (
                          <View
                            style={[styles.segment, !stacked && { width: '36%', maxWidth: 216 }]}
                          >
                            {tab('Online', online, () => setOnline(true))}
                            {tab('Wi-Fi only', !online, () => setOnline(false))}
                          </View>
                        )}
                      </View>
                    )}
                    {joining ? (
                      <>
                        <View style={stacked ? styles.vertical : styles.split}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Scan QR code"
                            style={({ pressed }) => [
                              styles.scan,
                              !stacked && styles.column,
                              pressed && { opacity: 0.8 },
                            ]}
                            onPress={() => {
                              Keyboard.dismiss();
                              setError('');
                              setScanning(true);
                            }}
                          >
                            <Image
                              source={require('../assets/valley.png')}
                              resizeMode="cover"
                              style={styles.scene}
                              accessible={false}
                            />
                            <View style={styles.tint} />
                            <View style={styles.glyph} pointerEvents="none">
                              {[0, 90, 180, 270].map((angle) => (
                                <View
                                  key={angle}
                                  style={[
                                    StyleSheet.absoluteFill,
                                    { transform: [{ rotate: angle + 'deg' }] },
                                  ]}
                                >
                                  <View style={styles.corner} />
                                </View>
                              ))}
                              <View style={styles.qrSquare} />
                              <View style={styles.qrSquare} />
                              <View style={styles.qrSquare} />
                              <View style={styles.qrTail}>
                                <View style={styles.qrDot} />
                              </View>
                            </View>
                            <View style={[styles.action, styles.raised]}>
                              <Text style={styles.dark}>Scan QR code</Text>
                            </View>
                          </Pressable>
                          {!stacked && <View style={styles.divider} />}
                          <View style={[styles.manual, !stacked && styles.column]}>
                            <Text style={styles.inviteTitle}>Have an invite?</Text>
                            <Text style={styles.noteLeft}>
                              Paste the link or code from your host.
                            </Text>
                            <TextInput
                              accessibilityLabel="Invite link or code"
                              autoCapitalize="none"
                              autoCorrect={false}
                              placeholder="Paste invite or link"
                              placeholderTextColor="#9cb3b6"
                              style={styles.input}
                              value={code}
                              onChangeText={(value) => {
                                setCode(value);
                                setError('');
                              }}
                              maxLength={200}
                              returnKeyType="go"
                              onSubmitEditing={() => {
                                if (canJoin) void begin();
                              }}
                            />
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ disabled: !canJoin }}
                              disabled={!canJoin}
                              style={[styles.action, !canJoin && styles.disabled]}
                              onPress={() => void begin()}
                            >
                              <Text style={[styles.dark, !canJoin && styles.muted]}>
                                Join game →
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                        <Text style={styles.note}>
                          Changes are saved on the host’s device. The game ends when the host
                          leaves.
                        </Text>
                      </>
                    ) : (
                      <>
                        <View
                          style={[
                            styles.row,
                            { justifyContent: 'space-between', flexWrap: 'wrap' },
                          ]}
                        >
                          <Text style={styles.prompt}>
                            {worlds.length ? 'Choose a world' : 'Create a world first.'}
                          </Text>
                          <Text style={styles.secondary}>
                            {online
                              ? 'Play across different networks.'
                              : 'Use the same private Wi-Fi network.'}
                          </Text>
                        </View>
                        {worlds.map((w) => {
                          const template = templates[w.base ?? 'hills'];
                          return (
                            <Pressable
                              key={w.id}
                              accessibilityRole="button"
                              accessibilityLabel={'Host ' + w.name + ', ' + template.name}
                              style={({ pressed }) => [
                                styles.row,
                                styles.world,
                                compact && { paddingVertical: 6 },
                                pressed && { opacity: 0.7 },
                              ]}
                              onPress={() => void begin(w)}
                            >
                              <Image style={{ width: 48, height: 48 }} source={template.icon} />
                              <View style={{ flex: 1, gap: 3 }}>
                                <Text numberOfLines={1} style={styles.info}>
                                  {w.name}
                                </Text>
                                <Text style={styles.secondary}>{template.name}</Text>
                              </View>
                              <View style={[styles.primary, styles.host]}>
                                <Text style={styles.dark}>Host ›</Text>
                              </View>
                            </Pressable>
                          );
                        })}
                        {worlds.length > 0 && (
                          <Text style={styles.note}>
                            Up to {MAX_PLAYERS} players · Everyone can edit the world.
                          </Text>
                        )}
                      </>
                    )}
                  </>
                )}
                {!!error && <Text style={{ color: '#ffb3a0' }}>{error}</Text>}
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </>
  );
}
const styles = StyleSheet.create({
  entry: {
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: '#071b1df2',
    borderWidth: 1,
    borderColor: '#496063',
    minHeight: 44,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  entryText: { fontSize: 15, fontWeight: '800', color: '#fffce9' },
  link: { color: '#bef47b', fontWeight: '800', fontSize: 15 },
  exit: { padding: 10, minHeight: 44, justifyContent: 'center' },
  shade: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000a' },
  panel: {
    backgroundColor: '#0c2124',
    width: '96%',
    maxWidth: 748,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#395254',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingRight: 44,
    gap: 12,
    marginBottom: 10,
  },
  confirmPanel: { maxWidth: 420 },
  confirmHeader: { paddingLeft: 44 },
  controls: { flexDirection: 'row', gap: 16 },
  segment: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: 13,
    backgroundColor: '#041618',
  },
  tab: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  activeTab: { backgroundColor: '#294338', borderColor: '#588648' },
  tabText: { color: '#b2cacc', fontWeight: '800', fontSize: 16, textAlign: 'center' },
  prompt: { fontSize: 16, fontWeight: '800', color: '#fffce9' },
  secondary: { color: '#b2cacc', fontSize: 15 },
  world: {
    backgroundColor: '#1b3438',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  host: {
    minWidth: 106,
    minHeight: 44,
    justifyContent: 'center',
    padding: 8,
    borderRadius: 10,
    borderBottomWidth: 3,
    borderBottomColor: '#94cb5f',
  },
  note: { color: '#bfd4d4', fontSize: 14, textAlign: 'center' },
  close: {
    position: 'absolute',
    right: 0,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, color: '#fffce8', fontWeight: '800', fontSize: 26 },
  question: { textAlign: 'center', fontSize: 27, lineHeight: 35 },
  confirmText: { textAlign: 'center', lineHeight: 21, marginBottom: 8 },
  text: { color: '#fffce8', fontSize: 15 },
  info: { color: '#fffce8', fontSize: 18, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  primary: { alignItems: 'center', padding: 13, backgroundColor: '#bef47b', borderRadius: 7 },
  dark: { fontWeight: '800', color: '#14272b', fontSize: 16 },
  inlineTabs: { width: '48%', maxWidth: 320, marginRight: '10%' },
  split: { flexDirection: 'row', gap: 22 },
  vertical: { gap: 14 },
  column: { flex: 1 },
  scan: {
    borderRadius: 14,
    overflow: 'hidden',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 168,
  },
  scene: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  tint: {
    ...StyleSheet.absoluteFill,
    backgroundImage: 'linear-gradient(180deg, rgba(4,41,25,0.6), rgba(12,33,22,0.87))',
  },
  glyph: {
    width: 68,
    height: 68,
    marginVertical: 18,
    padding: 13,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  corner: { width: 21, height: 21, borderTopWidth: 5, borderLeftWidth: 5, borderColor: '#c1f782' },
  qrSquare: { width: 17, height: 17, borderWidth: 5, borderColor: '#c1f782' },
  qrTail: {
    width: 11,
    height: 11,
    borderLeftWidth: 5,
    borderBottomWidth: 5,
    borderColor: '#c1f782',
  },
  qrDot: { position: 'absolute', left: 7, width: 5, height: 5, backgroundColor: '#c1f782' },
  action: {
    minHeight: 44,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#c1f782',
  },
  raised: {
    alignSelf: 'stretch',
    marginHorizontal: 16,
    marginBottom: 16,
    borderBottomWidth: 3,
    borderBottomColor: '#94cb5f',
  },
  divider: { width: 1, marginVertical: 5, backgroundColor: '#365154' },
  manual: { gap: 10, justifyContent: 'center' },
  inviteTitle: { color: '#fffce9', fontWeight: '800', fontSize: 19 },
  noteLeft: { color: '#b2cacc', fontSize: 14 },
  disabled: { backgroundColor: '#21393b' },
  muted: { color: '#91aaae' },
  input: {
    minHeight: 44,
    backgroundColor: '#071a1e',
    color: 'white',
    padding: 10,
    borderColor: '#688188',
    borderWidth: 1,
    borderRadius: 7,
    fontSize: 16,
  },
});
