export function isFirebaseConfigured(env: NodeJS.ProcessEnv = process.env) {
  return !!(
    env.FIREBASE_SERVICE_ACCOUNT?.trim() || env.FIRESTORE_EMULATOR_HOST
  );
}
