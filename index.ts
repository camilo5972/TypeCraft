import './src/polyfills/crypto.ts';
import 'react-native-webgpu';

import { registerRootComponent } from 'expo';
import App from './App.tsx';

registerRootComponent(App);
