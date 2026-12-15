import "server-only";
import { getContactConfig, sendContactEmail } from "@/lib/contact";
import type { ContactInput } from "@/lib/contact-validation";
import { db } from "./firebase";
import { AppError } from "./errors";
import { col, fingerprint, nextId, now, window } from "./store";
import type { MessageDoc } from "./content";

/** Stores one message per idempotency key, then tries to notify the owner by email. */
export async function storeContact(
  input: ContactInput,
  key: string,
  ip: string,
) {
  const ref = col("messages").doc(fingerprint(`key:${key}`));
  const ipHash = fingerprint(`ip:${ip}`);
  const config = getContactConfig(process.env);
  const stored = await db().runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data() as MessageDoc | undefined;
    if (existing) {
      if (
        existing.name !== input.name ||
        existing.email !== input.email ||
        existing.message !== input.message
      )
        throw new AppError(
          "idempotency_conflict",
          409,
          "This request key was already used.",
        );
      return { status: existing.notification_status };
    }
    const limit = await window(tx, `contact_${ipHash}`, 5, 10);
    const counter = await nextId(tx, "messages");
    const item: MessageDoc = {
      id: counter.id,
      name: input.name,
      email: input.email,
      message: input.message,
      ip_hash: ipHash,
      // "pending" until Resend answers, so a retry after a crash still sends it.
      notification_status: config ? "pending" : "not_configured",
      created_at: now(),
      read_at: null,
    };
    counter.commit();
    limit.record();
    tx.create(ref, item);
    return { status: item.notification_status };
  });
  // Anything not yet accepted is retried; Resend drops duplicates of the same key.
  if (stored.status === "accepted" || !config)
    return { notification: stored.status };
  // One immediate retry: the visitor's form does not replay a stored message.
  const send = () =>
    sendContactEmail(input, config, fetch, ref.id)
      .then((result) => (result.accepted ? "accepted" : "failed"))
      .catch(() => "failed");
  let notification = await send();
  if (
    notification !== "accepted" &&
    (await ref.get()).data()?.notification_status !== "accepted"
  )
    notification = await send();
  return db().runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() as MessageDoc | undefined;
    // Deleted meanwhile, or a concurrent attempt already succeeded.
    if (!current) return { notification };
    if (current.notification_status === "accepted")
      return { notification: "accepted" };
    tx.update(ref, { notification_status: notification });
    return { notification };
  });
}
