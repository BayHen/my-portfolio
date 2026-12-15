import { z } from "zod";

const text = (max: number, min = 1) => z.string().min(min).max(max);
const optional = <T extends z.ZodType>(schema: T) =>
  schema.nullable().default(null);
const list = () => optional(z.array(z.string().max(2000)).max(100));
// Stored normalised ("HTTPS://" becomes "https://"), which the public pages rely on.
const httpsUrl = z
  .url({ protocol: /^https$/i })
  .max(500)
  .transform((value) => new URL(value).href);
const id = z.number().int().positive();
// Firestore rejects documents above 1 MiB.
const fits = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value)) <= 900_000;
const tooLarge = { message: "Content is too large." };

export const loginSchema = z.object({
  email: z.email().max(254),
  password: text(128),
});

export const projectSchema = z
  .object({
    slug: text(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    title: text(200),
    summary: text(500),
    description: text(50000),
    category: optional(z.string().max(80)),
    status: z.string().max(80).default("draft"),
    is_featured: z.boolean().default(false),
    technology_ids: z.array(id).max(30).default([]),
    problem: optional(z.string().max(20000)),
    goals: list(),
    solution: optional(z.string().max(20000)),
    responsibilities: list(),
    architecture: optional(z.string().max(20000)),
    features: list(),
    challenges: optional(z.string().max(20000)),
    testing: optional(z.string().max(20000)),
    results: optional(z.string().max(20000)),
    lessons_learned: optional(z.string().max(20000)),
    repository_url: optional(httpsUrl),
    live_url: optional(httpsUrl),
  })
  .refine(fits, tooLarge);

export const technologySchema = z.object({
  name: text(100),
  category: text(40),
  group: optional(z.string().max(40)),
});

export const experienceSchema = z
  .object({
    role: text(160),
    organization: text(160),
    summary: text(10000),
    start_date: z.iso.date(),
    end_date: optional(z.iso.date()),
    current: z.boolean().default(false),
    position: z.number().int().min(0).default(0),
  })
  .refine((v) => !(v.current && v.end_date), {
    message: "Current experience cannot have an end date",
  })
  .refine((v) => v.current || v.end_date, {
    message: "Finished experience requires an end date",
  })
  .refine((v) => !v.end_date || v.end_date >= v.start_date, {
    message: "End date must follow start date",
  });

export const profileSchema = z
  .object({
    name: text(160),
    headline: text(250),
    introduction: optional(z.string().max(20000)),
    bio: text(20000),
    location: optional(z.string().max(160)),
    interests: z.array(z.string().max(200)).max(100).default([]),
    skills: z.array(z.string().max(200)).max(100).default([]),
    education: z
      .array(
        z.object({
          school: text(200),
          program: text(200),
          period: z.string().max(100).optional(),
        }),
      )
      .max(30)
      .default([]),
    social_links: z
      .array(z.object({ label: text(100), url: httpsUrl }))
      .max(30)
      .default([]),
    resume_url: optional(httpsUrl),
    public_email: optional(z.email().max(254)),
  })
  .refine(fits, tooLarge);

export const messageReadSchema = z.object({ read: z.boolean() });
export const altSchema = z.object({ alt: z.string().trim().min(3).max(300) });
export const assignmentSchema = z.object({
  asset_id: z.uuid(),
  project_id: optional(id),
});
export const gallerySchema = z.object({
  asset_ids: z.array(z.uuid()).max(30),
});
