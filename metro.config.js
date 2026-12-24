const { getDefaultConfig } = require('expo/metro-config');
const { getBundleModeMetroConfig } = require('react-native-worklets/bundleMode');

const withBareKit = require('expo-bare-kit/metro');
module.exports = withBareKit(getBundleModeMetroConfig(getDefaultConfig(__dirname)));
