import "server-only";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { isFirebaseConfigured } from "@/lib/firebase-config";

export { isFirebaseConfigured };

/** Accepts the service account JSON as is, or base64 encoded. */
function serviceAccount(raw: string) {
  const text = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    // Never echo the value: it holds a private key.
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid JSON.");
  }
}

function app() {
  const existing = getApps()[0];
  if (existing) return existing;
  if (process.env.FIRESTORE_EMULATOR_HOST)
    return initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID || "demo-devfolio",
    });
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("Firebase is not configured.");
  return initializeApp({ credential: cert(serviceAccount(raw)) });
}

export const db = () => getFirestore(app());
export const auth = () => getAuth(app());
