import React, { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ANIMALS, OBJECTS, Block, BLOCK_NAMES, RESOURCES, type BlockId } from './domain/blocks.ts';

const ICONS: Partial<Record<BlockId, number>> = {
  [Block.Grass]: require('../assets/blocks/1.png'),
  [Block.Dirt]: require('../assets/blocks/2.png'),
  [Block.Stone]: require('../assets/blocks/3.png'),
  [Block.Sand]: require('../assets/blocks/4.png'),
  [Block.Log]: require('../assets/blocks/5.png'),
  [Block.Planks]: require('../assets/blocks/6.png'),
  [Block.Leaves]: require('../assets/blocks/7.png'),
  [Block.Glass]: require('../assets/blocks/8.png'),
  [Block.Torch]: require('../assets/blocks/9.png'),
  [Block.Water]: require('../assets/blocks/10.png'),
  [Block.Lava]: require('../assets/blocks/15.png'),
  [Block.CaveRock]: require('../assets/blocks/16.png'),
  [Block.Sheep]: require('../assets/blocks/17.png'),
  [Block.Chicken]: require('../assets/blocks/18.png'),
  [Block.Pig]: require('../assets/blocks/34.png'),
  [Block.Fence]: require('../assets/blocks/19.png'),
  [Block.Window]: require('../assets/blocks/20.png'),
  [Block.Door]: require('../assets/blocks/22.png'),
  [Block.Campfire]: require('../assets/blocks/35.png'),
  [Block.Ladder]: require('../assets/blocks/30.png'),
};

export function ResourceIcon({ block, size }: { block: BlockId; size: number }) {
  return <Image source={ICONS[block]} fadeDuration={0} style={{ width: size, height: size }} />;
}

interface Props {
  favorites: readonly BlockId[];
  selected: BlockId;
  onSelect: (block: BlockId) => void;
  onAssign: (block: BlockId, slot: number) => void;
  onClose: () => void;
}

const categories = { Blocks: RESOURCES, Objects: OBJECTS, Animals: ANIMALS };
const category = (id: BlockId) =>
  ANIMALS.includes(id) ? 'Animals' : OBJECTS.includes(id) ? 'Objects' : 'Blocks';

export function ResourceGallery({ favorites, selected, onSelect, onAssign, onClose }: Props) {
  const [choice, setChoice] = useState(selected);
  const current = category(choice);
  const resources = categories[current];
  const last = React.useRef<Record<keyof typeof categories, BlockId>>({
    Blocks: Block.Grass,
    Objects: Block.Fence,
    Animals: Block.Sheep,
    [category(selected)]: selected,
  });
  function choose(block: BlockId) {
    last.current[category(block)] = block;
    setChoice(block);
  }
  return (
    <Modal
      transparent
      animationType="fade"
      supportedOrientations={['landscape', 'landscape-left', 'landscape-right']}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.shade}>
        <View style={styles.panel}>
          <View style={styles.header}>
            <Text style={styles.title}>Resources</Text>
            <View style={styles.tabs} accessibilityRole="tablist">
              {(['Blocks', 'Objects', 'Animals'] as const).map((tab) => {
                const active = tab === current;
                return (
                  <Pressable
                    key={tab}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => choose(last.current[tab])}
                    style={[styles.tab, active && styles.tabActive]}
                  >
                    <Text style={[styles.tabLabel, active && styles.tabSelected]}>{tab}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close resources"
              onPress={onClose}
              hitSlop={8}
            >
              <Text style={styles.close}>×</Text>
            </Pressable>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.content}>
            <View style={styles.grid}>
              {resources.map((block) => (
                <View key={block} style={styles.cell}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: choice === block }}
                    accessibilityLabel={BLOCK_NAMES[block]}
                    onPress={() => choose(block)}
                    style={[styles.card, choice === block && styles.active]}
                  >
                    <ResourceIcon block={block} size={34} />
                    <Text style={styles.name}>{BLOCK_NAMES[block]}</Text>
                  </Pressable>
                </View>
              ))}
            </View>
            {current === 'Objects' && (
              <Text style={styles.description}>
                {choice === Block.Campfire
                  ? 'Place on solid ground to light up the area.'
                  : choice === Block.Door
                    ? 'Leave two blocks free. Aim at either door and tap Open or Close.'
                    : choice === Block.Ladder
                      ? 'Mount on a wall. Move into the ladder to climb. Release to slide down.'
                      : choice === Block.Window
                        ? 'Place in a wall opening. Face the window as you build.'
                        : 'Place fences side by side to connect them and keep animals in.'}
              </Text>
            )}
            {current === 'Animals' && (
              <Text style={styles.description}>
                Use Place on solid ground to add a {BLOCK_NAMES[choice].toLowerCase()}.
              </Text>
            )}
            <Text style={styles.tip}>Favorites · Tap a slot to assign {BLOCK_NAMES[choice]}</Text>
            <View style={styles.row}>
              {favorites.map((block, index) => (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  accessibilityLabel={`Assign ${BLOCK_NAMES[choice]} to slot ${index + 1}, currently ${BLOCK_NAMES[block]}`}
                  style={[styles.card, styles.slot, block === choice && styles.active]}
                  onPress={() => onAssign(choice, index)}
                >
                  <Text style={styles.number}>{index + 1}</Text>
                  <ResourceIcon block={block} size={24} />
                </Pressable>
              ))}
            </View>
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            style={styles.primary}
            onPress={() => onSelect(choice)}
          >
            <Text style={styles.primaryText}>Use {BLOCK_NAMES[choice]}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#050d12b8' },
  panel: {
    width: '94%',
    maxWidth: 570,
    maxHeight: '98%',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#52666b',
    backgroundColor: '#111e24',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 43,
  },
  tabs: { flexDirection: 'row', gap: 4 },
  tab: {
    height: 40,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderBottomWidth: 2,
    borderColor: 'transparent',
  },
  tabActive: { borderColor: '#bef47b' },
  tabLabel: { fontSize: 14, fontWeight: '700', color: '#b8c9cf' },
  tabSelected: { color: '#bef47b' },
  description: { fontSize: 12, color: '#fffce8', marginVertical: 6 },
  title: { fontSize: 20, fontWeight: '800', color: '#fffce8' },
  close: { fontSize: 26, color: '#e1eddf', width: 36, textAlign: 'center' },
  content: { paddingBottom: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '16.66%', padding: 3 },
  card: {
    backgroundColor: '#22323a',
    borderColor: '#3e5159',
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    height: 60,
    gap: 3,
  },
  active: { borderColor: '#bef47b', backgroundColor: '#364930', borderWidth: 2 },
  name: { fontSize: 11, fontWeight: '700', color: '#f7f7ee' },
  tip: { fontSize: 12, fontWeight: '600', color: '#cedbd5', marginVertical: 8 },
  row: { flexDirection: 'row', gap: 5 },
  slot: { flex: 1, height: 44 },
  number: { position: 'absolute', top: 2, left: 3, fontSize: 9, color: '#cedbd5' },
  primary: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#bef47b',
    height: 41,
    borderRadius: 9,
    marginTop: 6,
  },
  primaryText: { color: '#16240d', fontSize: 15, fontWeight: '800' },
});
