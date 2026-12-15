import "server-only";
import { createHmac } from "node:crypto";
import type {
  DocumentData,
  DocumentReference,
  Transaction,
} from "firebase-admin/firestore";
import { db } from "./firebase";
import { AppError } from "./errors";

export const col = (name: string) => db().collection(name);
export const now = () => new Date().toISOString();

// Portfolio data is small: read whole collections and filter in memory, so no indexes are needed.
export async function all<T>(name: string): Promise<T[]> {
  return (await col(name).get()).docs.map((doc) => doc.data() as T);
}

export const counterRef = (name: string) => col("counters").doc(name);

/** Numeric ids keep the API the admin UI already speaks. Read before any write in the transaction. */
export async function nextId(tx: Transaction, name: string) {
  const ref = counterRef(name);
  const id = ((await tx.get(ref)).data()?.value ?? 0) + 1;
  return { id, commit: () => tx.set(ref, { value: id }) };
}

/** Pass the transaction or batch that makes the change, so both commit or neither. */
export function audit(
  writer: { set(ref: DocumentReference, data: DocumentData): unknown } | null,
  action: string,
  target?: { type: string; id: string | number },
) {
  const ref: DocumentReference = col("auditEvents").doc();
  const event = {
    action,
    target_type: target?.type ?? null,
    target_id: target ? String(target.id) : null,
    created_at: now(),
  };
  return writer ? writer.set(ref, event) : ref.set(event);
}

export const fingerprint = (value: string) =>
  createHmac(
    "sha256",
    process.env.CONTACT_HASH_SECRET ||
      process.env.FIREBASE_SERVICE_ACCOUNT ||
      "emulator",
  )
    .update(value)
    .digest("hex");

/** Sliding window shared by all server instances. Returns the ref and the hits still counted. */
export async function window(
  tx: Transaction,
  key: string,
  limit: number,
  minutes: number,
) {
  const ref = col("rateLimits").doc(key);
  const since = Date.now() - minutes * 60_000;
  const hits: number[] = ((await tx.get(ref)).data()?.hits ?? []).filter(
    (at: number) => at >= since,
  );
  if (hits.length >= limit)
    throw new AppError(
      "rate_limited",
      429,
      "Too many requests. Try again later.",
    );
  return {
    record: () => tx.set(ref, { hits: [...hits, Date.now()] }),
    clear: () => ref.delete(),
  };
}
