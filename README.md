# TypeCraft

A first-person voxel sandbox built with **React Native, TypeGPU Kit and TypeScript** for iOS and Android. Explore a seeded landscape, fly above the trees, or pick a block and build. Each world lives on your device.

![A first-person view panning across a grassy ridge and jumping above the valley](docs/media/gameplay.gif)

## Why TypeGPU Kit?

I wanted to see how much of a 3D game I could write in TypeScript, from the touch controls down to the shaders.

React Native handles the world picker, joystick and hotbar. [TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/kit/hosting/#on-react-native) hosts the game loop on a separate worker runtime. When you drag the joystick, the UI sends movement input to that runtime, where the simulation and renderer share the same world state.

The interesting part is [TypeGPU](https://docs.swmansion.com/TypeGPU/). I can define the vertex layout and write the lighting and fog shaders in TypeScript. TypeGPU generates WGSL for WebGPU, and [react-native-webgpu](https://docs.swmansion.com/TypeGPU/integration/react-native/) connects the scene to a native canvas. You can follow the whole rendering pipeline in [scene.ts](src/scene.ts).

That makes it practical to share the 3D code across two native builds. For a game with a tight frame budget or a large world, a dedicated engine or platform-specific code in a language like C++ may still be a better fit. This project explores the workflow, without claiming performance parity.

## Inside the game

| [World library](docs/media/worlds.png) | [In-game view](docs/media/terrain.png) |
| --- | --- |
| ![Local world picker with a cabin overlooking a valley](docs/media/worlds.png) | ![Grassy hillside with the joystick, eight block types and build controls](docs/media/terrain.png) |

_Captured on the iOS Simulator._

- **Explore** a 256 × 256 world with 128 vertical layers. Move with the joystick, drag to look around, and jump or fly.
- **Build** with eight block types. Aim at a face and tap Place, or hold Break to remove successive blocks.
- **Resume** any of five local worlds. [SQLite and TanStack DB](src/storage/worldDatabase.ts) store the seed, edits and player position so the game works offline.

The [terrain generator](src/domain/terrain.ts) recreates the landscape from its seed. The [mesher](src/renderer/terrainMesh.ts) divides it into 16 × 16 chunks and skips hidden faces. Editing one block recalculates at most nine columns, including neighbors across chunk boundaries.

## Run locally

Use Node.js 22, npm and a WebGPU-capable device or simulator. Install Xcode on macOS for iOS or Android Studio with the Android SDK for Android. The native WebGPU and SQLite modules require a development build. Expo Go cannot run this project.

```sh
git clone https://github.com/camilo5972/TypeCraft.git
cd TypeCraft
npm ci
```

Choose one [native build](https://docs.expo.dev/more/expo-cli/#compiling). Expo generates the native project on the first run.

```sh
npm run ios
# or
npm run android
```

For a physical iPhone, configure signing in Xcode or set APPLE_TEAM_ID in .env.local. After installing the app, run `npm start` to restart Metro.

The install step applies [compatibility patches](patches/) for Metro, Worklets and the TanStack SQLite adapter. Keep the lockfile and postinstall script together when updating dependencies.
