# TypeCraft

**TypeCraft** is a first-person creative voxel sandbox for iOS and Android, built with React Native, TypeScript and TypeGPU Kit. Build offline or invite one friend to explore and edit a saved world together. The host’s phone runs the shared world and keeps the save.

![A first-person view panning across a grassy ridge and jumping above the valley](docs/media/gameplay.gif)

## Why TypeGPU Kit?

I wanted to see how much of a 3D game I could write in TypeScript, from the touch controls down to the shaders.

React Native handles the world picker, joystick and hotbar. [TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/kit/hosting/#on-react-native) hosts the game loop on a separate worker runtime. When you drag the joystick, the UI sends movement input to that runtime, where the simulation and renderer share the same world state.

The interesting part is [TypeGPU](https://docs.swmansion.com/TypeGPU/). I can define the vertex layout and write the lighting and fog shaders in TypeScript. TypeGPU generates WGSL for WebGPU, and [react-native-webgpu](https://docs.swmansion.com/TypeGPU/integration/react-native/) connects the scene to a native canvas. You can follow the whole rendering pipeline in [scene.ts](src/scene.ts).

That makes it practical to share the 3D code across two native builds. For a game with a tight frame budget or a large world, a dedicated engine or platform-specific code in a language like C++ may still be a better fit. This project explores the workflow, without claiming performance parity.

## Inside the game

| [World library](docs/media/worlds.png)                                         | [In-game view](docs/media/terrain.png)                                                             |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| ![Local world picker with a cabin overlooking a valley](docs/media/worlds.png) | ![Grassy hillside with the joystick, eight block types and build controls](docs/media/terrain.png) |

_Earlier iOS Simulator captures. The current library highlights the last world played and puts Multiplayer and Credits on the cover._

### Worlds and saves

Create up to **five local worlds**. Each seed generates a 256 × 256 landscape with 128 vertical layers.

- **Green Hills** has rolling terrain, trees, roaming animals, drifting clouds and sunlight that changes with the time of day.
- **Dungeons** mixes tunnels with larger caverns, water, lava, bridges and sculptures. Use torches or campfires to light the way. You can place animals here yourself.

Choose **Continue** to resume the most recent world or use the play button on another row. The trash button shows the seed and asks for confirmation before deleting a world and its builds. [TanStack DB and SQLite](src/storage/worldDatabase.ts) persist world metadata, player position, favorites, animals and terrain edits on the device.

### Controls and resources

| Action        | How to use it                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Move and look | Drag the joystick to move and swipe the view to aim. Jump, build or break blocks while moving.                                                                     |
| Fly           | Toggle **Fly** and use **+** and **−** to change altitude. Tap the planet to show or hide coordinates.                                                             |
| Build         | Aim at a face and tap **Place**. Hold **Break** to remove successive blocks. Fragments match the block, with haptic feedback on supported devices.                 |
| Customize     | Open **Resources**, choose an item and tap a favorite slot to replace it. Assign several favorites without closing the gallery, or use the selected item directly. |
| Interact      | Aim at a door to switch **Place** to **Open** or **Close**. Use **Attack** separately to avoid hitting animals while mining.                                       |

The eight hotbar slots draw from [three resource categories](src/domain/blocks.ts).

- **Blocks** — Grass, dirt, stone, sand, logs, planks, leaves, glass, torches, water, lava and cave rock. Torches mount on floors or walls and pulse gently. Water and lava animate. Standing in lava triggers a pulsing screen warning and haptics.
- **Objects** — Connect wooden fences to enclose animals, fit windows into walls, leave two blocks free for doors and place campfires on solid ground. Mount ladders on walls, move into them to climb and release to slide down.
- **Animals** — Place sheep, chickens and pigs on solid ground. Nearby animals wander, graze, react to threats and recover health over time. Distant animals pause simulation. Calls and movement sounds fade with distance. See [animal behavior](src/game/animals.ts) and [audio](src/game/voices.ts).

## Two-player multiplayer

### Host a world

1. Open **Multiplayer → Host world**. Choose **Online** for different networks or **Wi-Fi only** for a shared local network.
2. Tap **Host** beside a saved world. Keep TypeCraft open on both devices.
3. Show the QR code, choose **Share invite** to send a private link or use **Show code** for manual entry. Share only with someone you trust. Whoever uses the invite first can edit your world.

### Join a friend

- **Scan** — Open **Multiplayer → Join game → Scan QR code**, allow camera access and point it at the host’s screen. Confirm **Join this world?** with **Join game**.
- **Open a link** — A `typecraft://join/…` link opens the same confirmation in TypeCraft.
- **Paste** — Paste the full invite link or code under **Have an invite?** and tap **Join game**. This works without camera access.

### How the connection works

There is **no dedicated game server**. [React Native Bare Kit](https://github.com/holepunchto/react-native-bare-kit) and Expo Bare Kit run [the networking worker](peer.js) separately from the game. Both modes use encrypted peer-to-peer connections.

| Mode       | Connection                                                                                                                                                                         | If it fails                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Online     | [HyperDHT](https://github.com/holepunchto/hyperdht) uses public peers for discovery and UDP hole punching. Gameplay goes directly between phones. No gameplay relay is configured. | Carrier NAT or firewalls can prevent a direct connection. Try switching hosts or changing networks.                                 |
| Wi-Fi only | The guest connects to the host’s private IPv4 address on TCP port 42816 using bare-net and Hyperswarm Secret Stream. This path skips public discovery.                             | Allow local network access, connect both phones to the same private Wi-Fi and check that the network allows devices to communicate. |

[Match.ts](src/Match.ts) transfers the starting world in chunks, with an **8 MiB limit** on the serialized snapshot. Both phones regenerate the base terrain from its seed. The host processes shared actions, runs animal AI and saves edits. The guest’s copy stays in memory. The [multiplayer protocol](src/game/multiplayer.ts) carries player poses, building and attack actions, door changes, terrain edits, animal state and sound events.

Opening the pause menu keeps the shared world running. If the guest leaves, the host can continue solo. If the host leaves, the session ends for both players. Create a fresh invite after a disconnect.

## Rendering and storage

The [terrain generator](src/domain/terrain.ts) recreates each landscape from its seed. The [mesher](src/renderer/terrainMesh.ts) groups terrain into 16 × 16 chunks and skips hidden faces. The database stores edits by chunk so the original landscape can be regenerated locally.

## Run locally

Use Node.js 22, npm and a WebGPU-capable device or simulator. Install Xcode on macOS for iOS or Android Studio with the Android SDK for Android. The native WebGPU, Bare Kit and SQLite modules require a development build. Expo Go cannot run this project.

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

## Verification

Run these checks from the repository root.

```sh
npm run typecheck
npm run check
node tests/invite.mjs
node tests/multiplayer.cjs
```

The invite suite checks QR decoding, links, manual codes and invalid input. The simulation suite checks shared movement, host authority, building, doors, animals and disconnection.

On macOS, run `node tests/peer.cjs` on private Wi-Fi or `node tests/peer.cjs --online` to exercise public DHT discovery. Both are local round trips. To verify cross-network play, put one phone on cellular data and the other on Wi-Fi, join an online session, edit a block from each device and reopen the host’s save after leaving.

## Credits

Developed by [Camilo Henao Navarro](https://github.com/camilo5972). Open **Credits** on the home screen for the [in-app acknowledgments](src/Credits.tsx).

- **Audio** — Sheep calls and alerts use [SHEEP by Stu9](https://pixabay.com/sound-effects/nature-sheep-352668/) under the [Pixabay Content License](https://pixabay.com/service/license-summary/). Pig grunts, chicken calls, footsteps and feeding sounds were synthesized for TypeCraft.
- **Typography** — [Space Grotesk](https://fonts.google.com/specimen/Space+Grotesk) by Florian Karsten, SIL Open Font License 1.1.
- **Networking and invitations** — [Holepunch](https://github.com/holepunchto), Bare, React Native Bare Kit, Expo Bare Kit, HyperDHT, bare-net, Hyperswarm Secret Stream, Expo Crypto, [toqr](https://www.npmjs.com/package/toqr), [fast-png](https://www.npmjs.com/package/fast-png), Expo Camera and React Native Linking.
- **AI assistance** — AI tools assisted with development, artwork, procedural textures, voxel models and sound synthesis. The sheep recording is credited separately above.
