import "server-only";
import type { DocumentReference, Transaction } from "firebase-admin/firestore";
import type { z } from "zod";
import { db } from "./firebase";
import { AppError, notFound } from "./errors";
import { all, audit, col, nextId, now } from "./store";
import type {
  experienceSchema,
  profileSchema,
  projectSchema,
  technologySchema,
} from "./schemas";

export type ProjectDoc = z.infer<typeof projectSchema> & {
  id: number;
  published_at: string | null;
  images: { id: number; src: string; alt: string; position: number }[];
  created_at: string;
  updated_at: string;
};
export type TechnologyDoc = z.infer<typeof technologySchema> & { id: number };
export type ExperienceDoc = z.infer<typeof experienceSchema> & {
  id: number;
  published_at: string | null;
};
export type ProfileDoc = z.infer<typeof profileSchema> & {
  published_at: string | null;
};
export type MessageDoc = {
  id: number;
  name: string;
  email: string;
  message: string;
  ip_hash: string;
  notification_status: string;
  created_at: string;
  read_at: string | null;
};

const projectRef = (id: number) => col("projects").doc(String(id));
const technologyRef = (id: number) => col("technologies").doc(String(id));
const experienceRef = (id: number) => col("experiences").doc(String(id));
const profileRef = () => col("profile").doc("main");

async function read<T>(ref: DocumentReference, kind: string, tx?: Transaction) {
  const snapshot = await (tx ? tx.get(ref) : ref.get());
  if (!snapshot.exists) throw notFound(kind);
  return snapshot.data() as T;
}

// Projects
export async function listProjects() {
  return (await all<ProjectDoc>("projects")).sort((a, b) => b.id - a.id);
}
export const getProject = (id: number) =>
  read<ProjectDoc>(projectRef(id), "Project");

export function saveProject(data: z.infer<typeof projectSchema>, id?: number) {
  return db().runTransaction(async (tx) => {
    const current = id
      ? await read<ProjectDoc>(projectRef(id), "Project", tx)
      : null;
    const sameSlug = await tx.get(
      col("projects").where("slug", "==", data.slug),
    );
    if (sameSlug.docs.some((doc) => doc.data().id !== id))
      throw new AppError("slug_conflict", 409, "Project slug already exists.");
    const technologyIds = [...new Set(data.technology_ids)];
    const found = technologyIds.length
      ? await tx.getAll(...technologyIds.map(technologyRef))
      : [];
    if (found.some((doc) => !doc.exists))
      throw new AppError(
        "invalid_technologies",
        400,
        "Unknown technology IDs.",
      );
    const created = current ? null : await nextId(tx, "projects");
    const item: ProjectDoc = {
      ...data,
      technology_ids: technologyIds,
      id: current?.id ?? created!.id,
      published_at: current?.published_at ?? null,
      images: current?.images ?? [],
      created_at: current?.created_at ?? now(),
      updated_at: now(),
    };
    created?.commit();
    tx.set(projectRef(item.id), item);
    audit(tx, current ? "project_updated" : "project_created", {
      type: "project",
      id: item.id,
    });
    return item;
  });
}

export function setProjectPublished(id: number, published: boolean) {
  return db().runTransaction(async (tx) => {
    const item = await read<ProjectDoc>(projectRef(id), "Project", tx);
    if (published && !(item.title && item.summary && item.description))
      throw new AppError(
        "incomplete_project",
        400,
        "Project content is incomplete.",
      );
    item.published_at = published ? now() : null;
    if (published && item.status === "draft") item.status = "published";
    if (!published && item.status === "published") item.status = "draft";
    item.updated_at = now();
    tx.set(projectRef(id), item);
    audit(tx, published ? "project_published" : "project_unpublished", {
      type: "project",
      id,
    });
    return item;
  });
}

export function deleteProject(id: number) {
  return db().runTransaction(async (tx) => {
    const item = await read<ProjectDoc>(projectRef(id), "Project", tx);
    if (item.images.length)
      throw new AppError(
        "images_attached",
        409,
        "Remove project images before deleting.",
      );
    const assignments = await tx.get(
      col("assignments").where("project_id", "==", id),
    );
    assignments.docs.forEach((doc) => tx.delete(doc.ref));
    tx.delete(projectRef(id));
    audit(tx, "project_deleted", { type: "project", id });
  });
}

// Technologies
export async function listTechnologies() {
  return (await all<TechnologyDoc>("technologies")).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export function saveTechnology(
  data: z.infer<typeof technologySchema>,
  id?: number,
) {
  return db().runTransaction(async (tx) => {
    if (id) await read(technologyRef(id), "Technology", tx);
    const sameName = await tx.get(
      col("technologies").where("name", "==", data.name),
    );
    if (sameName.docs.some((doc) => doc.data().id !== id))
      throw new AppError("name_conflict", 409, "Technology already exists.");
    const created = id ? null : await nextId(tx, "technologies");
    const item = { id: id ?? created!.id, ...data };
    created?.commit();
    tx.set(technologyRef(item.id), item);
    audit(tx, id ? "technology_updated" : "technology_created", {
      type: "technology",
      id: item.id,
    });
    return item;
  });
}

export function deleteTechnology(id: number) {
  return db().runTransaction(async (tx) => {
    await read(technologyRef(id), "Technology", tx);
    const used = await tx.get(
      col("projects").where("technology_ids", "array-contains", id).limit(1),
    );
    if (!used.empty)
      throw new AppError(
        "technology_in_use",
        409,
        "Technology is assigned to a project.",
      );
    tx.delete(technologyRef(id));
    audit(tx, "technology_deleted", { type: "technology", id });
  });
}

// Experiences
export async function listExperiences() {
  return (await all<ExperienceDoc>("experiences")).sort(
    (a, b) => a.position - b.position || a.id - b.id,
  );
}

export function saveExperience(
  data: z.infer<typeof experienceSchema>,
  id?: number,
) {
  return db().runTransaction(async (tx) => {
    const current = id
      ? await read<ExperienceDoc>(experienceRef(id), "Experience", tx)
      : null;
    const created = current ? null : await nextId(tx, "experiences");
    const item: ExperienceDoc = {
      ...data,
      id: current?.id ?? created!.id,
      published_at: current?.published_at ?? null,
    };
    created?.commit();
    tx.set(experienceRef(item.id), item);
    audit(tx, current ? "experience_updated" : "experience_created", {
      type: "experience",
      id: item.id,
    });
    return item;
  });
}

export function setExperiencePublished(id: number, published: boolean) {
  return db().runTransaction(async (tx) => {
    const item = await read<ExperienceDoc>(experienceRef(id), "Experience", tx);
    item.published_at = published ? now() : null;
    tx.set(experienceRef(id), item);
    audit(tx, published ? "experience_published" : "experience_unpublished", {
      type: "experience",
      id,
    });
    return item;
  });
}

export function deleteExperience(id: number) {
  return db().runTransaction(async (tx) => {
    await read(experienceRef(id), "Experience", tx);
    tx.delete(experienceRef(id));
    audit(tx, "experience_deleted", { type: "experience", id });
  });
}

// Profile
export async function getProfile() {
  return ((await profileRef().get()).data() as ProfileDoc | undefined) ?? null;
}

export function saveProfile(data: z.infer<typeof profileSchema>) {
  return db().runTransaction(async (tx) => {
    const current = (await tx.get(profileRef())).data() as
      ProfileDoc | undefined;
    const item = { ...data, published_at: current?.published_at ?? null };
    tx.set(profileRef(), item);
    audit(tx, "settings_updated", { type: "profile", id: 1 });
    return item;
  });
}

export function setProfilePublished(published: boolean) {
  return db().runTransaction(async (tx) => {
    const item = await read<ProfileDoc>(profileRef(), "Profile", tx);
    item.published_at = published ? now() : null;
    tx.set(profileRef(), item);
    audit(tx, published ? "settings_published" : "settings_unpublished", {
      type: "profile",
      id: 1,
    });
    return item;
  });
}

// Messages
const toMessage = (item: MessageDoc) => ({
  id: item.id,
  name: item.name,
  email: item.email,
  message: item.message,
  notification_status: item.notification_status,
  created_at: item.created_at,
  read_at: item.read_at,
});

export async function listMessages(query: {
  search?: string;
  read?: boolean;
  limit: number;
  offset: number;
}) {
  const search = query.search?.toLowerCase();
  return (await all<MessageDoc>("messages"))
    .filter(
      (item) =>
        (!search ||
          item.email.toLowerCase().includes(search) ||
          item.name.toLowerCase().includes(search)) &&
        (query.read === undefined || !!item.read_at === query.read),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(query.offset, query.offset + query.limit)
    .map(toMessage);
}

async function messageRef(id: number) {
  const found = await col("messages").where("id", "==", id).limit(1).get();
  if (found.empty) throw notFound("Message");
  return found.docs[0].ref;
}

export async function markMessage(id: number, isRead: boolean) {
  const read_at = isRead ? now() : null;
  const batch = db()
    .batch()
    .update(await messageRef(id), { read_at });
  audit(batch, "message_status_updated", { type: "message", id });
  await batch.commit();
  return { id, read_at };
}

export async function deleteMessage(id: number) {
  const batch = db()
    .batch()
    .delete(await messageRef(id));
  audit(batch, "message_deleted", { type: "message", id });
  await batch.commit();
}

export async function overview() {
  const [projects, messages] = await Promise.all([
    listProjects(),
    all<MessageDoc>("messages"),
  ]);
  return {
    projects: projects.length,
    drafts: projects.filter((item) => !item.published_at).length,
    messages_unread: messages.filter((item) => !item.read_at).length,
  };
}
