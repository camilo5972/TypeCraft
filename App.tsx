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
          <GameScreen
            key={world.id}
            world={world}
            chunks={chunks}
            onBack={() => setWorld(undefined)}
          />
        ) : (
          <WorldsScreen onOpen={(selectedWorld) => void openWorld(selectedWorld)} />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
