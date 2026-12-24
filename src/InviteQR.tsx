import { MAX_PLAYERS } from './game/multiplayer.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Image,
  Linking,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Camera, CameraView } from 'expo-camera';
import { inviteLink, inviteQr, joinCommand } from './invite.ts';

function usePreviewSize() {
  const { width, height } = useWindowDimensions();
  return Math.max(138, Math.floor(Math.min(228, height * 0.92 - 92, width * 0.36)));
}

export function HostInvite({
  code,
  cancel,
  ids,
  names,
  start,
}: {
  code: string;
  cancel: () => void;
  ids: number[];
  names: string[];
  start: () => void;
}) {
  const size = usePreviewSize();
  const link = inviteLink(code);
  const uri = useMemo(() => inviteQr(link), [link]);
  const [showCode, setShowCode] = useState(false);
  return (
    <View style={s.row}>
      <Image
        accessibilityLabel="Private TypeCraft invite QR code"
        source={{ uri }}
        style={{ width: size, height: size }}
        fadeDuration={0}
      />
      <View style={s.details}>
        <Text style={s.title}>
          Lobby · {ids.length} / {MAX_PLAYERS}
        </Text>
        <Text style={s.text}>
          {names[0]} (host, you)
          {ids
            .slice(1)
            .map((id) => '  ·  ' + names[id])
            .join('')}
        </Text>
        {ids.length === 1 && <Text style={s.text}>Share this QR code with your friends.</Text>}
        <Pressable
          accessibilityRole="button"
          disabled={ids.length < 2}
          style={[s.primary, ids.length < 2 && { opacity: 0.45 }]}
          onPress={start}
        >
          <Text style={s.dark}>Start game</Text>
        </Pressable>
        <Text style={s.text}>
          {ids.length === MAX_PLAYERS ? 'Room full' : 'Anyone with this invite can join.'}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={s.primary}
          onPress={() => void Share.share({ message: link }).catch(() => setShowCode(true))}
        >
          <Text style={s.dark}>Share invite</Text>
        </Pressable>
        <View style={s.actions}>
          <Pressable
            accessibilityRole="button"
            style={s.action}
            onPress={() => setShowCode(!showCode)}
          >
            <Text style={s.link}>{showCode ? 'Hide code' : 'Show code'}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[s.action, { marginLeft: 'auto' }]}
            onPress={cancel}
          >
            <Text style={s.link}>Cancel</Text>
          </Pressable>
        </View>
        {showCode && (
          <Text selectable style={s.code}>
            {code}
          </Text>
        )}
      </View>
    </View>
  );
}

export function InviteScanner({
  onInvite,
  onBack,
}: {
  onInvite: (invite: string) => void;
  onBack: () => void;
}) {
  const size = usePreviewSize();
  const [status, setStatus] = useState<'asking' | 'ready' | 'denied' | 'failed'>('asking');
  const [invalid, setInvalid] = useState(false);
  const done = useRef(false);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    let mounted = true;
    let checking = false;
    done.current = false;
    async function checkPermission(allowPrompt: boolean) {
      if (checking) return;
      checking = true;
      try {
        let permission = await Camera.getCameraPermissionsAsync();
        if (mounted && allowPrompt && !permission.granted && permission.canAskAgain) {
          permission = await Camera.requestCameraPermissionsAsync();
        }
        if (mounted) setStatus(permission.granted ? 'ready' : 'denied');
      } catch {
        if (mounted) setStatus('failed');
      } finally {
        checking = false;
      }
    }
    // Android can pause the activity while its permission dialog is visible.
    // Release the preview, but keep the scanner open through that transition.
    const sub = AppState.addEventListener('change', (state) => {
      const foreground = state === 'active';
      setActive(foreground);
      if (foreground) void checkPermission(false);
      else setStatus('asking');
    });
    void checkPermission(true);
    return () => {
      mounted = false;
      done.current = true;
      sub.remove();
    };
  }, []);
  const scanning = active && status === 'ready';
  return (
    <View style={s.row}>
      <View style={[s.preview, { width: size, height: size }]}>
        {scanning ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onMountError={() => setStatus('failed')}
            onBarcodeScanned={({ data }) => {
              if (done.current) return;
              if (!joinCommand(data)) {
                setInvalid(true);
                return;
              }
              done.current = true;
              onInvite(data);
            }}
          />
        ) : (
          <Text style={s.text}>
            {status === 'asking' ? 'Starting camera…' : 'Camera unavailable'}
          </Text>
        )}
      </View>
      <View style={s.details}>
        <Text style={s.title}>Scan QR code</Text>
        <Text style={s.text}>
          {status === 'denied'
            ? 'Allow camera access in Settings or paste the invite instead.'
            : status === 'failed'
              ? 'Could not open the camera. You can still paste the invite.'
              : 'Point your camera at the QR code on the host’s screen.'}
        </Text>
        {invalid && scanning && (
          <Text style={s.warning}>That QR code is not a TypeCraft invite. Try another code.</Text>
        )}
        {status === 'denied' && (
          <Pressable
            accessibilityRole="button"
            style={s.primary}
            onPress={() => void Linking.openSettings().catch(() => setStatus('failed'))}
          >
            <Text style={s.dark}>Open Settings</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          style={s.action}
          onPress={() => {
            done.current = true;
            onBack();
          }}
        >
          <Text style={s.link}>Back to Join game</Text>
        </Pressable>
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  details: { flex: 1, gap: 10 },
  title: { color: '#fffce8', fontSize: 17, fontWeight: '800' },
  text: { color: '#c9d9db', fontSize: 14, lineHeight: 19, textAlign: 'auto' },
  code: { color: '#c9d9db', fontSize: 12 },
  warning: { color: '#ffb3a0', fontSize: 14 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  action: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 4 },
  link: { color: '#bef47b', fontWeight: '800', fontSize: 15 },
  primary: { alignItems: 'center', padding: 13, backgroundColor: '#bef47b', borderRadius: 7 },
  dark: { fontWeight: '800', color: '#14272b', fontSize: 16 },
  preview: {
    backgroundColor: '#061115',
    borderColor: '#bef47b',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
