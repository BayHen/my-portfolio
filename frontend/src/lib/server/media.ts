import "server-only";
import { randomUUID } from "node:crypto";
import { del, put } from "@vercel/blob";
import sharp from "sharp";
import { db } from "./firebase";
import { AppError, notFound } from "./errors";
import { all, audit, col, now } from "./store";
import type { ProjectDoc } from "./content";

/** Vercel rejects request bodies above 4.5 MB. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const GLOBAL_SLOTS = [
  "hero_avatar",
  "hero_background",
  "about_profile",
  "open_graph",
];
const TYPES: Record<string, [string, string]> = {
  jpeg: ["image/jpeg", "jpg"],
  png: ["image/png", "png"],
  webp: ["image/webp", "webp"],
};

export type AssetDoc = {
  id: string;
  url: string;
  alt: string;
  content_type: string;
  byte_size: number;
  width: number;
  height: number;
  created_at: string;
};
export type AssignmentDoc = {
  slot: string;
  project_id: number | null;
  position: number;
  asset_id: string;
};

const assetRef = (id: string) => col("media").doc(id);
/** The document id makes one image per slot, project and position. */
const assignmentRef = (slot: string, projectId: number | null, position = 0) =>
  col("assignments").doc(`${slot}__${projectId ?? "global"}__${position}`);

async function inspect(file: File) {
  if (file.size > MAX_IMAGE_BYTES)
    throw new AppError("image_too_large", 413, "Image exceeds 4 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const invalid = () =>
    new AppError("invalid_image", 400, "Unsupported image or dimensions.");
  const options = { limitInputPixels: 6000 * 6000 };
  const meta = await sharp(bytes, options)
    .metadata()
    .catch(() => {
      throw invalid();
    });
  const type = TYPES[meta.format ?? ""];
  const { width = 0, height = 0 } = meta;
  if (!type || width < 100 || height < 100 || width > 6000 || height > 6000)
    throw invalid();
  // Decoding the pixels rejects truncated or disguised files.
  await sharp(bytes, options)
    .stats()
    .catch(() => {
      throw invalid();
    });
  return { bytes, contentType: type[0], suffix: type[1], width, height };
}

async function upload(file: File) {
  const image = await inspect(file);
  if (!process.env.BLOB_READ_WRITE_TOKEN)
    throw new AppError(
      "storage_unavailable",
      503,
      "Image storage is not configured.",
    );
  const blob = await put(`media/${randomUUID()}.${image.suffix}`, image.bytes, {
    access: "public",
    contentType: image.contentType,
  });
  return {
    url: blob.url,
    content_type: image.contentType,
    byte_size: image.bytes.length,
    width: image.width,
    height: image.height,
  };
}

/** Best effort: a leftover file is harmless, failing after the database commit is not. */
const removeFile = (url: string) =>
  del(url).catch(() => console.warn("Could not delete a stored image."));

async function asset(id: string) {
  const item = (await assetRef(id).get()).data() as AssetDoc | undefined;
  if (!item) throw notFound("Media asset");
  return item;
}

const assignments = async () =>
  (await all<AssignmentDoc>("assignments")).sort(
    (a, b) =>
      (a.project_id ?? 0) - (b.project_id ?? 0) ||
      a.slot.localeCompare(b.slot) ||
      a.position - b.position,
  );

const withUsage = (item: AssetDoc, entries: AssignmentDoc[]) => ({
  ...item,
  usage: entries
    .filter((entry) => entry.asset_id === item.id)
    .map(({ slot, project_id, position }) => ({ slot, project_id, position })),
});

export async function listMedia(search: string, limit: number, offset: number) {
  const [items, entries] = await Promise.all([
    all<AssetDoc>("media"),
    assignments(),
  ]);
  const found = items
    .filter((item) => item.alt.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    items: found
      .slice(offset, offset + limit)
      .map((item) => withUsage(item, entries)),
    total: found.length,
    limit,
    offset,
  };
}

export async function mediaDetail(id: string) {
  return withUsage(await asset(id), await assignments());
}

export const mediaUrl = async (id: string) => (await asset(id)).url;

export async function uploadMedia(file: File, alt: string) {
  const stored = await upload(file);
  const item: AssetDoc = {
    id: randomUUID(),
    alt,
    created_at: now(),
    ...stored,
  };
  try {
    const batch = db().batch().create(assetRef(item.id), item);
    audit(batch, "media_uploaded", { type: "media", id: item.id });
    await batch.commit();
  } catch (error) {
    await removeFile(stored.url);
    throw error;
  }
  return withUsage(item, []);
}

export async function updateMediaAlt(id: string, alt: string) {
  await asset(id);
  const batch = db().batch().update(assetRef(id), { alt });
  audit(batch, "media_updated", { type: "media", id });
  await batch.commit();
  return mediaDetail(id);
}

export async function replaceMedia(id: string, file: File) {
  await asset(id);
  const stored = await upload(file);
  let previousUrl: string;
  try {
    // Read in the transaction, so overlapping replacements each delete their own predecessor.
    previousUrl = await db().runTransaction(async (tx) => {
      const item = (await tx.get(assetRef(id))).data() as AssetDoc | undefined;
      if (!item) throw notFound("Media asset");
      tx.update(assetRef(id), stored);
      audit(tx, "media_replaced", { type: "media", id });
      return item.url;
    });
  } catch (error) {
    await removeFile(stored.url);
    throw error;
  }
  await removeFile(previousUrl);
  return mediaDetail(id);
}

export async function deleteMedia(id: string) {
  const url = await db().runTransaction(async (tx) => {
    const item = (await tx.get(assetRef(id))).data() as AssetDoc | undefined;
    if (!item) throw notFound("Media asset");
    const used = await tx.get(
      col("assignments").where("asset_id", "==", id).limit(1),
    );
    if (!used.empty)
      throw new AppError(
        "media_in_use",
        409,
        "Remove image assignments before deleting.",
      );
    tx.delete(assetRef(id));
    audit(tx, "media_deleted", { type: "media", id });
    return item.url;
  });
  await removeFile(url);
}

export async function adminAssignments() {
  const [items, entries] = await Promise.all([
    all<AssetDoc>("media"),
    assignments(),
  ]);
  const byId = new Map(items.map((item) => [item.id, item]));
  return entries.flatMap((entry) => {
    const item = byId.get(entry.asset_id);
    if (!item) return [];
    return [
      {
        slot: entry.slot,
        project_id: entry.project_id,
        position: entry.position,
        asset: { id: item.id, url: item.url, alt: item.alt },
      },
    ];
  });
}

/** Global slots and images of published projects only. */
export async function publicAssignments() {
  const [entries, projects] = await Promise.all([
    adminAssignments(),
    all<ProjectDoc>("projects"),
  ]);
  const slugs = new Map(
    projects
      .filter((item) => item.published_at)
      .map((item) => [item.id, item.slug]),
  );
  return entries
    .filter((entry) => entry.project_id === null || slugs.has(entry.project_id))
    .map((entry) => ({
      ...entry,
      project_slug:
        entry.project_id === null ? null : slugs.get(entry.project_id)!,
    }));
}

function checkSlot(slot: string, projectId: number | null) {
  const global = GLOBAL_SLOTS.includes(slot);
  if (!global && slot !== "project_thumbnail")
    throw new AppError("invalid_slot", 400, "Unsupported image slot.");
  if (global !== (projectId === null))
    throw new AppError("invalid_slot", 400, "Invalid project for image slot.");
}

export function assignMedia(
  slot: string,
  assetId: string,
  projectId: number | null,
) {
  checkSlot(slot, projectId);
  return db().runTransaction(async (tx) => {
    if (!(await tx.get(assetRef(assetId))).exists)
      throw notFound("Media asset");
    if (
      projectId !== null &&
      !(await tx.get(col("projects").doc(String(projectId)))).exists
    )
      throw notFound("Project");
    tx.set(assignmentRef(slot, projectId), {
      slot,
      project_id: projectId,
      asset_id: assetId,
      position: 0,
    });
    audit(tx, "media_assigned", { type: "media", id: assetId });
    return { slot, project_id: projectId, asset_id: assetId };
  });
}

export function unassignMedia(slot: string, projectId: number | null) {
  checkSlot(slot, projectId);
  return db().runTransaction(async (tx) => {
    const ref = assignmentRef(slot, projectId);
    const current = (await tx.get(ref)).data() as AssignmentDoc | undefined;
    if (!current) throw notFound("Assignment");
    tx.delete(ref);
    audit(tx, "media_unassigned", { type: "media", id: current.asset_id });
  });
}

export function setGallery(projectId: number, assetIds: string[]) {
  if (new Set(assetIds).size !== assetIds.length)
    throw new AppError(
      "invalid_gallery",
      400,
      "Gallery images must be unique.",
    );
  return db().runTransaction(async (tx) => {
    if (!(await tx.get(col("projects").doc(String(projectId)))).exists)
      throw notFound("Project");
    const found = assetIds.length
      ? await tx.getAll(...assetIds.map(assetRef))
      : [];
    if (found.some((doc) => !doc.exists))
      throw new AppError("invalid_gallery", 400, "Unknown media asset.");
    const existing = await tx.get(
      col("assignments").where("project_id", "==", projectId),
    );
    existing.docs
      .filter((doc) => doc.data().slot === "project_gallery")
      .forEach((doc) => tx.delete(doc.ref));
    assetIds.forEach((assetId, position) =>
      tx.set(assignmentRef("project_gallery", projectId, position), {
        slot: "project_gallery",
        project_id: projectId,
        asset_id: assetId,
        position,
      }),
    );
    audit(tx, "gallery_updated", { type: "project", id: projectId });
    return { asset_ids: assetIds };
  });
}
