import * as ExpoCrypto from 'expo-crypto';

type SecureRandomProvider = {
  getRandomValues: (array: unknown) => unknown;
  randomUUID: () => string;
};

const currentCrypto = Reflect.get(globalThis, 'crypto') as
  | Partial<SecureRandomProvider>
  | undefined;
const secureRandomProvider = Object.assign(currentCrypto ?? {}, {
  getRandomValues: currentCrypto?.getRandomValues ?? ExpoCrypto.getRandomValues,
  randomUUID: currentCrypto?.randomUUID ?? ExpoCrypto.randomUUID,
}) as SecureRandomProvider;

if (currentCrypto !== secureRandomProvider) {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: secureRandomProvider,
    writable: true,
  });
}
