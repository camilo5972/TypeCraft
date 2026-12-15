const worklets = {
  bundleMode: true,
  strictGlobal: true,
  importForwarding: {
    moduleNames: ['typegpu', '@typegpu/noise', '@typegpu/color', '@typegpu/kit'],
    relativePaths: ['@typegpu/kit', 'src/hosts.ts'],
  },
};

module.exports = function (api) {
  api.cache(true);

  return {
    presets: [['babel-preset-expo', { worklets: false, reanimated: false }]],
    plugins: ['unplugin-typegpu/babel', ['react-native-worklets/plugin', worklets]],
  };
};
