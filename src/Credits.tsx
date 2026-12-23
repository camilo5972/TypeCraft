import React, { useState } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const credits: { title: string; description: string; links?: [string, string][] }[] = [
  {
    title: 'Development',
    description: 'Camilo Henao Navarro',
    links: [['GitHub · @camilo5972', 'https://github.com/camilo5972']],
  },
  {
    title: 'Sound effects',
    description:
      'Sheep calls and alerts use SHEEP by Stu9. Pig grunts, chicken calls, footsteps and feeding sounds were synthesized for TypeCraft.',
    links: [
      ['SHEEP · Pixabay', 'https://pixabay.com/sound-effects/nature-sheep-352668/'],
      ['Pixabay Content License', 'https://pixabay.com/service/license-summary/'],
    ],
  },
  {
    title: 'Art & assets',
    description:
      'TypeCraft voxel models, procedural textures and pixel art previews. Space Grotesk by Florian Karsten, SIL Open Font License 1.1.',
    links: [['Space Grotesk · Google Fonts', 'https://fonts.google.com/specimen/Space+Grotesk']],
  },
  {
    title: 'AI disclosure',
    description:
      'AI tools assisted with development, artwork, procedural textures, voxel models and sound synthesis. The sheep recording is credited separately above.',
  },
  {
    title: 'Technology',
    description:
      'React Native · Expo · TypeGPU Kit · WebGPU · React Native Worklets · Gesture Handler · TanStack DB · OP-SQLite',
  },
];

export function Credits({ left, top }: { left: number; top: number }) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        style={[styles.trigger, { left, top }]}
        onPress={() => setVisible(true)}
      >
        <Text style={styles.button}>Credits</Text>
      </Pressable>
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        supportedOrientations={['landscape', 'landscape-left', 'landscape-right']}
        onRequestClose={() => setVisible(false)}
      >
        <SafeAreaView style={styles.shade}>
          <View style={styles.panel}>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>
                Credits
              </Text>
              <Pressable accessibilityRole="button" onPress={() => setVisible(false)} hitSlop={8}>
                <Text style={styles.button}>Done</Text>
              </Pressable>
            </View>
            <ScrollView>
              {credits.map((section) => (
                <View key={section.title} style={styles.section}>
                  <Text style={styles.heading}>{section.title}</Text>
                  <Text selectable style={styles.body}>
                    {section.description}
                  </Text>
                  {section.links?.map(([label, url]) => (
                    <Pressable
                      accessibilityRole="link"
                      key={url}
                      onPress={() =>
                        void Linking.openURL(url).catch(() =>
                          Alert.alert('Could not open link', url),
                        )
                      }
                    >
                      <Text style={styles.link}>{label} ↗</Text>
                    </Pressable>
                  ))}
                </View>
              ))}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    position: 'absolute',
    borderRadius: 10,
    backgroundColor: '#10191ee6',
    paddingHorizontal: 15,
    minHeight: 44,
    justifyContent: 'center',
  },
  button: { fontWeight: '800', color: '#bef47b', fontSize: 15 },
  shade: { flex: 1, backgroundColor: '#030a10bb', justifyContent: 'center', alignItems: 'center' },
  panel: {
    backgroundColor: '#142127',
    width: '85%',
    maxWidth: 570,
    maxHeight: '94%',
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingBottom: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 52,
  },
  title: { color: '#fffce8', fontWeight: '800', fontSize: 22 },
  section: { paddingVertical: 10, borderTopWidth: 1, borderColor: '#374b52', gap: 5 },
  heading: { fontSize: 16, fontWeight: '700', color: '#fafaf1' },
  body: { fontSize: 14, lineHeight: 20, color: '#cedbd5' },
  link: { color: '#bef47b', paddingVertical: 8, fontWeight: '600' },
});
