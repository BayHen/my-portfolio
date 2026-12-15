import "server-only";
import * as content from "./content";
import * as media from "./media";
import { AppError, notFound } from "./errors";
import {
  altSchema,
  assignmentSchema,
  experienceSchema,
  gallerySchema,
  messageReadSchema,
  profileSchema,
  projectSchema,
  technologySchema,
} from "./schemas";

export type AdminRequest = {
  method: string;
  path: string[];
  query: URLSearchParams;
  body: () => Promise<unknown>;
  form: () => Promise<FormData>;
};
export type AdminResult =
  { status: number; data?: unknown } | { redirect: string };

const ok = (data: unknown): AdminResult => ({ status: 200, data });
const created = (data: unknown): AdminResult => ({ status: 201, data });
const empty: AdminResult = { status: 204 };

const invalidQuery = () =>
  new AppError("validation_error", 422, "Invalid query.");

function integer(
  value: string | null,
  fallback: number,
  min: number,
  max: number,
) {
  const number = value === null ? fallback : Number(value);
  if (!Number.isInteger(number) || number < min || number > max)
    throw invalidQuery();
  return number;
}

function flag(value: string | null) {
  if (value !== null && value !== "true" && value !== "false")
    throw invalidQuery();
  return value === null ? undefined : value === "true";
}

function recordId(value: string) {
  if (!/^[1-9]\d{0,14}$/.test(value)) throw notFound("Record");
  return Number(value);
}

/** Asset ids become document ids: accept UUIDs only. */
function assetId(value: string) {
  if (!/^[0-9a-f-]{36}$/i.test(value)) throw notFound("Media asset");
  return value;
}

/** Internal timestamps are not part of the HTTP contract. */
function projectData(item: content.ProjectDoc) {
  const data: Partial<content.ProjectDoc> = { ...item };
  delete data.created_at;
  delete data.updated_at;
  return data;
}

async function upload(request: AdminRequest) {
  const form = await request.form();
  const file = form.get("file");
  if (!(file instanceof File))
    throw new AppError("validation_error", 422, "A file is required.");
  return { file, form };
}

/** Administrator routes. The caller has already checked the session, CSRF token and origin. */
export async function adminApi(request: AdminRequest): Promise<AdminResult> {
  const { method, path, query } = request;
  const [resource, first, second] = path;
  const route = `${method} ${resource}`;

  if (resource === "media") return mediaApi(request);
  if (path.length === 1) {
    if (route === "GET overview") return ok(await content.overview());
    if (route === "GET projects")
      return ok((await content.listProjects()).map(projectData));
    if (route === "POST projects")
      return created(
        projectData(
          await content.saveProject(projectSchema.parse(await request.body())),
        ),
      );
    if (route === "GET technologies")
      return ok(await content.listTechnologies());
    if (route === "POST technologies")
      return created(
        await content.saveTechnology(
          technologySchema.parse(await request.body()),
        ),
      );
    if (route === "GET experiences") return ok(await content.listExperiences());
    if (route === "POST experiences")
      return created(
        await content.saveExperience(
          experienceSchema.parse(await request.body()),
        ),
      );
    if (route === "GET profile") return ok(await content.getProfile());
    if (route === "PUT profile")
      return ok(
        await content.saveProfile(profileSchema.parse(await request.body())),
      );
    if (route === "GET messages") {
      return ok(
        await content.listMessages({
          search: query.get("search")?.slice(0, 100) || undefined,
          read: flag(query.get("read")),
          limit: integer(query.get("limit"), 50, 1, 100),
          offset: integer(query.get("offset"), 0, 0, 100000),
        }),
      );
    }
  }
  if (resource === "profile" && path.length === 2 && method === "POST") {
    if (first === "publish") return ok(await content.setProfilePublished(true));
    if (first === "unpublish")
      return ok(await content.setProfilePublished(false));
  }
  if (first && path.length === 2) {
    if (resource === "projects") {
      const id = recordId(first);
      if (method === "GET")
        return ok(projectData(await content.getProject(id)));
      if (method === "PUT")
        return ok(
          projectData(
            await content.saveProject(
              projectSchema.parse(await request.body()),
              id,
            ),
          ),
        );
      if (method === "DELETE") {
        await content.deleteProject(id);
        return empty;
      }
    }
    if (resource === "technologies") {
      const id = recordId(first);
      if (method === "PUT")
        return ok(
          await content.saveTechnology(
            technologySchema.parse(await request.body()),
            id,
          ),
        );
      if (method === "DELETE") {
        await content.deleteTechnology(id);
        return empty;
      }
    }
    if (resource === "experiences") {
      const id = recordId(first);
      if (method === "PUT")
        return ok(
          await content.saveExperience(
            experienceSchema.parse(await request.body()),
            id,
          ),
        );
      if (method === "DELETE") {
        await content.deleteExperience(id);
        return empty;
      }
    }
    if (resource === "messages") {
      const id = recordId(first);
      if (method === "PATCH") {
        const { read } = messageReadSchema.parse(await request.body());
        return ok(await content.markMessage(id, read));
      }
      if (method === "DELETE") {
        await content.deleteMessage(id);
        return empty;
      }
    }
  }
  if (
    path.length === 3 &&
    method === "POST" &&
    (second === "publish" || second === "unpublish")
  ) {
    const published = second === "publish";
    if (resource === "projects")
      return ok(
        projectData(
          await content.setProjectPublished(recordId(first), published),
        ),
      );
    if (resource === "experiences")
      return ok(
        await content.setExperiencePublished(recordId(first), published),
      );
  }
  throw notFound("Route");
}

async function mediaApi(request: AdminRequest): Promise<AdminResult> {
  const { method, path, query } = request;
  const [, first, second, third] = path;

  if (path.length === 1) {
    if (method === "GET")
      return ok(
        await media.listMedia(
          (query.get("search") ?? "").slice(0, 100),
          integer(query.get("limit"), 24, 1, 100),
          integer(query.get("offset"), 0, 0, 100000),
        ),
      );
    if (method === "POST") {
      const { file, form } = await upload(request);
      const { alt } = altSchema.parse({ alt: form.get("alt") });
      return created(await media.uploadMedia(file, alt));
    }
  } else if (first === "assignments") {
    if (path.length === 2 && method === "GET")
      return ok(await media.adminAssignments());
    if (path.length === 3 && method === "PUT") {
      const data = assignmentSchema.parse(await request.body());
      return ok(
        await media.assignMedia(second, data.asset_id, data.project_id),
      );
    }
    if (path.length === 3 && method === "DELETE") {
      const project = query.get("project_id");
      await media.unassignMedia(
        second,
        project === null ? null : recordId(project),
      );
      return empty;
    }
  } else if (first === "projects") {
    if (path.length === 4 && third === "gallery" && method === "PUT") {
      const { asset_ids } = gallerySchema.parse(await request.body());
      return ok(await media.setGallery(recordId(second), asset_ids));
    }
  } else {
    const id = assetId(first);
    if (path.length === 2) {
      if (method === "GET") return ok(await media.mediaDetail(id));
      if (method === "PATCH") {
        const { alt } = altSchema.parse(await request.body());
        return ok(await media.updateMediaAlt(id, alt));
      }
      if (method === "DELETE") {
        await media.deleteMedia(id);
        return empty;
      }
    }
    if (path.length === 3 && second === "file") {
      if (method === "GET") return { redirect: await media.mediaUrl(id) };
      if (method === "PUT") {
        const { file } = await upload(request);
        return ok(await media.replaceMedia(id, file));
      }
    }
  }
  throw notFound("Route");
}
