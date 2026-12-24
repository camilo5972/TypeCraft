import { invitePrefix, joinCommand } from './src/invite.ts';
import { Alert, Linking } from 'react-native';
import type { Match } from './src/Match.ts';
import React, { useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GameScreen } from './src/GameScreen.tsx';
import { WorldsScreen } from './src/WorldsScreen.tsx';
import type { PersistedChunkEdits } from './src/domain/blocks.ts';
import {
  initializeWorldDatabase,
  listWorldChunks,
  type WorldRecord,
} from './src/storage/worldDatabase.ts';

export default function App() {
  const [world, setWorld] = useState<WorldRecord>();
  const [chunks, setChunks] = useState<PersistedChunkEdits[]>([]);
  const [opening, setOpening] = useState(false);
  const [incoming, setIncoming] = useState<string>();
  const consumeInvite = React.useCallback(() => setIncoming(undefined), []);
  const offerInvite = React.useEffectEvent((url: string) => {
    if (!url.startsWith('typecraft:')) return;
    if (!url.startsWith(invitePrefix) || !joinCommand(url)) {
      Alert.alert('Invalid invite', 'Ask the host for a new TypeCraft invite.');
      return;
    }
    setIncoming(url);
    if (world || opening)
      Alert.alert(
        'Invite received',
        'Return to My Worlds to review the invite. Your current game will stay open until you leave.',
      );
  });
  React.useEffect(() => {
    let active = true;
    let received = false;
    const sub = Linking.addEventListener('url', ({ url }) => {
      received = true;
      offerInvite(url);
    });
    void Linking.getInitialURL()
      .then((url) => {
        if (active && !received && url) offerInvite(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      sub.remove();
    };
  }, []);
  const [match, setMatch] = useState<Match>();
  const current = React.useRef<Match | undefined>(undefined);
  function leave() {
    current.current?.close();
    current.current = undefined;
    setMatch(undefined);
    setWorld(undefined);
    setChunks([]);
  }
  React.useEffect(() => () => current.current?.close(), []);

  async function openWorld(selectedWorld: WorldRecord) {
    if (opening) return;
    setOpening(true);
    try {
      await initializeWorldDatabase();
      setChunks(await listWorldChunks(selectedWorld.id));
      setWorld(selectedWorld);
    } finally {
      setOpening(false);
    }
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {world ? (
          <GameScreen key={world.id} world={world} chunks={chunks} match={match} onBack={leave} />
        ) : (
          <WorldsScreen
            incoming={incoming}
            consumeInvite={consumeInvite}
            onPlay={(game, session) => {
              current.current = session;
              setMatch(session);
              setChunks(game.chunks);
              setWorld(game.world);
            }}
            onDisconnect={(session, reason) => {
              if (current.current !== session) return;
              if (session.role === 'guest') leave();
              else {
                current.current = undefined;
                setMatch(undefined);
              }
              Alert.alert(
                'Multiplayer ended',
                reason + (session.role === 'host' ? ' You can keep playing solo.' : ''),
              );
            }}
            onOpen={(selectedWorld) => void openWorld(selectedWorld)}
          />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
