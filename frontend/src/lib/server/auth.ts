import "server-only";
import { createHash } from "node:crypto";
import { auth, db, isFirebaseConfigured } from "./firebase";
import { AppError } from "./errors";
import { audit, col, fingerprint, window } from "./store";

export const COOKIE_NAME = "devfolio_admin";
export const SESSION_SECONDS = 8 * 3600;

export type Session = {
  uid: string;
  email: string;
  expires_at: string;
  csrf_token: string;
  id: string;
};

/** Derived from the HttpOnly cookie, which another origin cannot read. */
export const csrfFor = (cookie: string) =>
  createHash("sha256").update(`csrf:${cookie}`).digest("hex");

const revokedRef = (id: string) => col("revokedSessions").doc(id);

async function verifyPassword(email: string, password: string) {
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const key = emulator ? "emulator" : process.env.FIREBASE_API_KEY;
  if (!key || !process.env.ADMIN_UID)
    throw new AppError("not_configured", 503, "Admin login is not configured.");
  const origin = emulator
    ? `http://${emulator}/identitytoolkit.googleapis.com`
    : "https://identitytoolkit.googleapis.com";
  const response = await fetch(
    `${origin}/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) return null;
  const { idToken } = (await response.json()) as { idToken: string };
  const decoded = await auth().verifyIdToken(idToken);
  return decoded.uid === process.env.ADMIN_UID ? idToken : null;
}

/** Five failures per address and email in 15 minutes, on top of Firebase's own throttling. */
export async function login(email: string, password: string, ip: string) {
  const key = `login_${fingerprint(`${ip}|${email.toLowerCase()}`)}`;
  // Counted before the password check so parallel guesses cannot slip past.
  const attempt = await db().runTransaction(async (tx) => {
    const failures = await window(tx, key, 5, 15);
    failures.record();
    return failures;
  });
  const idToken = await verifyPassword(email, password);
  if (!idToken) {
    await audit(null, "login_failed");
    throw new AppError("invalid_credentials", 401, "Invalid credentials.");
  }
  await attempt.clear();
  const cookie = await auth().createSessionCookie(idToken, {
    expiresIn: SESSION_SECONDS * 1000,
  });
  await audit(null, "login_success");
  return { cookie, email, csrf_token: csrfFor(cookie) };
}

export async function getSession(
  cookie: string | undefined,
): Promise<Session | null> {
  if (!cookie || !isFirebaseConfigured() || !process.env.ADMIN_UID) return null;
  try {
    const decoded = await auth().verifySessionCookie(cookie, true);
    if (decoded.uid !== process.env.ADMIN_UID) return null;
    const id = createHash("sha256").update(cookie).digest("hex");
    if ((await revokedRef(id).get()).exists) return null;
    return {
      uid: decoded.uid,
      email: decoded.email ?? "",
      expires_at: new Date(decoded.exp * 1000).toISOString(),
      csrf_token: csrfFor(cookie),
      id,
    };
  } catch (error) {
    // Only auth/* failures mean "signed out"; outages must not look like that.
    if ((error as { code?: string }).code?.startsWith("auth/")) return null;
    throw error;
  }
}

/**
 * Ends this session at once (Firebase revocation only has one-second resolution),
 * then revokes every other session of the single administrator.
 */
export async function logout(session: Session) {
  const batch = db()
    .batch()
    .set(revokedRef(session.id), { expires_at: session.expires_at });
  audit(batch, "logout");
  await batch.commit();
  await auth().revokeRefreshTokens(session.uid);
}
