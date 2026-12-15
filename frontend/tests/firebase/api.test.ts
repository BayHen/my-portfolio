import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sharp from "sharp";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@vercel/blob", () => ({
  put: vi.fn(async (name: string) => ({ url: `https://blob.test/${name}` })),
  del: vi.fn(async () => undefined),
}));
vi.mock("@/lib/contact", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/contact")>()),
  getContactConfig: vi.fn(() => null),
  sendContactEmail: vi.fn(),
}));

import { del, put } from "@vercel/blob";
import * as admin from "@/app/api/admin/[...path]/route";
import { POST as contact } from "@/app/api/contact/route";
import { getContactConfig, sendContactEmail } from "@/lib/contact";
import { auth, db } from "@/lib/server/firebase";
import { replaceMedia } from "@/lib/server/media";
import * as site from "@/lib/portfolio-api";

const ORIGIN = "http://localhost:3000";
const EMAIL = "owner@example.test";
const PASSWORD = "correct-horse-battery";
const project = {
  slug: "demo",
  title: "Demo",
  summary: "Summary",
  description: "Description",
};
let cookie = "";
let csrf = "";

async function call(
  method: keyof typeof admin,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const [pathname, search = ""] = path.split("?");
  const init: Record<string, string> = {
    host: "localhost:3000",
    origin: ORIGIN,
    cookie,
    "x-csrf-token": csrf,
    ...headers,
  };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    init["content-type"] = "application/json";
  }
  const handler = admin[method] as typeof admin.GET;
  const response = await handler(
    new NextRequest(`${ORIGIN}/api/admin/${pathname}?${search}`, {
      method: method as string,
      headers: init,
      body: payload,
    }),
    { params: Promise.resolve({ path: pathname.split("/") }) },
  );
  const text = await response.text();
  return { response, data: text ? JSON.parse(text) : undefined };
}

const status = async (...args: Parameters<typeof call>) =>
  (await call(...args)).response.status;

async function signIn() {
  cookie = csrf = "";
  const { response, data } = await call("POST", "login", {
    email: EMAIL,
    password: PASSWORD,
  });
  expect(response.status).toBe(200);
  cookie = response.headers.get("set-cookie")!.split(";")[0];
  expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  csrf = data.csrf_token;
}

async function imageForm(width = 200, alt?: string) {
  const bytes = await sharp({
    create: { width, height: width, channels: 3, background: "#123456" },
  })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], "a.png"));
  if (alt) form.set("alt", alt);
  return form;
}

beforeAll(async () => {
  process.env.BLOB_READ_WRITE_TOKEN = "test-token";
  await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/demo-devfolio/accounts`,
    { method: "DELETE" },
  );
  const owner = await auth().createUser({ email: EMAIL, password: PASSWORD });
  await auth().createUser({
    email: "other@example.test",
    password: PASSWORD,
  });
  process.env.ADMIN_UID = owner.uid;
});

beforeEach(async () => {
  await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-devfolio/databases/(default)/documents`,
    { method: "DELETE" },
  );
  await signIn();
});

describe("access control", () => {
  it("requires a session, CSRF token and same origin", async () => {
    expect(await status("GET", "projects", undefined, { cookie: "" })).toBe(
      401,
    );
    expect(
      await status("GET", "projects", undefined, {
        cookie: "devfolio_admin=forged",
      }),
    ).toBe(401);
    expect(
      await status("POST", "projects", project, { "x-csrf-token": "no" }),
    ).toBe(403);
    expect(
      await status("POST", "projects", project, {
        origin: "https://evil.example",
      }),
    ).toBe(403);
  });

  it("rejects wrong passwords and accounts other than the owner", async () => {
    cookie = "";
    const attempt = (email: string, password: string) =>
      status("POST", "login", { email, password });
    expect(await attempt("other@example.test", PASSWORD)).toBe(401);
    for (let i = 0; i < 5; i++) expect(await attempt(EMAIL, "wrong")).toBe(401);
    expect(await attempt(EMAIL, PASSWORD)).toBe(429);
  });

  it("logs out at once, even within the sign-in second", async () => {
    expect(await status("POST", "logout")).toBe(200);
    expect(await status("GET", "session")).toBe(401);
  });

  it("logs out", async () => {
    // Firebase revocation has one-second resolution.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await status("POST", "logout")).toBe(200);
    expect(await status("GET", "session")).toBe(401);
  });
});

describe("content", () => {
  it("uses local content when Firebase is unconfigured", async () => {
    vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
    try {
      const projects = await site.loadProjects();
      expect(projects.length).toBeGreaterThan(0);
      expect(await site.loadProject(projects[0].slug)).toEqual(projects[0]);
      expect(await site.loadProfile()).toMatchObject({ placeholder: true });
      expect(await site.loadMediaAssignments()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps the admin project response shape", async () => {
    const { response, data } = await call("POST", "projects", project);
    expect(response.status).toBe(201);
    expect(data).toEqual({
      ...project,
      id: expect.any(Number),
      category: null,
      status: "draft",
      is_featured: false,
      published_at: null,
      technology_ids: [],
      images: [],
      problem: null,
      goals: null,
      solution: null,
      responsibilities: null,
      architecture: null,
      features: null,
      challenges: null,
      testing: null,
      results: null,
      lessons_learned: null,
      repository_url: null,
      live_url: null,
    });
  });

  it("publishes a project with technologies to the public site", async () => {
    const tech = (
      await call("POST", "technologies", {
        name: "FastAPI",
        category: "framework",
      })
    ).data;
    expect(
      await status("POST", "technologies", {
        name: "FastAPI",
        category: "tool",
      }),
    ).toBe(409);
    const saved = await call("POST", "projects", {
      ...project,
      technology_ids: [tech.id],
    });
    expect(saved.response.status).toBe(201);
    expect(await status("POST", "projects", project)).toBe(409);
    expect(await site.loadProject("demo")).toBeNull();
    expect(await status("POST", `projects/${saved.data.id}/publish`)).toBe(200);
    expect((await site.loadProject("demo"))?.technologies).toEqual([
      { name: "FastAPI", category: "framework", group: undefined },
    ]);
    expect(await status("DELETE", `technologies/${tech.id}`)).toBe(409);
    await call("POST", `projects/${saved.data.id}/unpublish`);
    expect(await site.loadProjects()).toEqual([]);
    expect(await status("DELETE", `projects/${saved.data.id}`)).toBe(204);
    expect(await status("DELETE", `technologies/${tech.id}`)).toBe(204);
  });

  it("validates input", async () => {
    expect(
      await status("POST", "projects", { ...project, slug: "Not Valid" }),
    ).toBe(422);
    expect(
      await status("POST", "projects", {
        ...project,
        live_url: "http://insecure.example",
      }),
    ).toBe(422);
    expect(
      await status("POST", "projects", { ...project, technology_ids: [99] }),
    ).toBe(400);
    expect(await status("GET", "projects/99")).toBe(404);
    expect(await status("GET", "nothing")).toBe(404);
  });

  it.each(["messages?read=invalid", "messages?limit=0", "media?limit=0"])(
    "rejects invalid list query parameters for %s",
    async (path) => {
      expect(await status("GET", path)).toBe(422);
    },
  );

  it("rejects education entries the public page cannot render", async () => {
    expect(
      await status("PUT", "profile", {
        name: "Owner",
        headline: "Developer",
        bio: "Bio",
        education: [{ school: { nested: true }, program: "CS" }],
      }),
    ).toBe(422);
  });

  it("rejects a project above the Firestore payload budget", async () => {
    const longEntry = "\u6f22".repeat(2000);
    expect(
      await status("POST", "projects", {
        ...project,
        goals: Array<string>(100).fill(longEntry),
        responsibilities: Array<string>(51).fill(longEntry),
      }),
    ).toBe(422);
    expect((await call("GET", "projects")).data).toEqual([]);
  });

  it("manages experiences and the profile", async () => {
    const role = {
      role: "Developer",
      organization: "Acme",
      summary: "Work",
      start_date: "2024-01-01",
      current: true,
    };
    expect(
      await status("POST", "experiences", { ...role, current: false }),
    ).toBe(422);
    const { data } = await call("POST", "experiences", role);
    await call("POST", `experiences/${data.id}/publish`);
    expect(await site.loadExperiences()).toHaveLength(1);

    expect((await call("GET", "profile")).data).toBeNull();
    await call("PUT", "profile", {
      name: "Owner",
      headline: "Developer",
      bio: "Bio",
      social_links: [{ label: "GitHub", url: "https://github.com/example" }],
    });
    expect(await site.loadProfile()).toBeNull();
    await call("POST", "profile/publish");
    expect((await site.loadProfile())?.name).toBe("Owner");
    expect(await site.loadSocialLinks()).toHaveLength(1);
  });

  it("publishes valid social links with a case-insensitive HTTPS scheme", async () => {
    const label = "GitHub";
    expect(
      await status("PUT", "profile", {
        name: "Owner",
        headline: "Developer",
        bio: "Bio",
        social_links: [{ label, url: "HTTPS://github.com/example" }],
      }),
    ).toBe(200);
    expect(await status("POST", "profile/publish")).toBe(200);
    expect(await site.loadSocialLinks()).toEqual([
      { label, url: "https://github.com/example", placeholder: false },
    ]);
  });
});

describe("media", () => {
  it("uploads, assigns, protects and deletes images", async () => {
    expect(await status("POST", "media", await imageForm(50, "Small"))).toBe(
      400,
    );
    const bad = new FormData();
    bad.set("file", new File(["not an image"], "a.png"));
    bad.set("alt", "Broken");
    expect(await status("POST", "media", bad)).toBe(400);

    const { data: asset } = await call(
      "POST",
      "media",
      await imageForm(200, "Portrait"),
    );
    expect(asset.url).toMatch(/^https:\/\/blob\.test\/media\//);
    expect(
      await status("PUT", "media/assignments/hero_avatar", {
        asset_id: asset.id,
      }),
    ).toBe(200);
    expect((await site.loadMediaAssignments())[0].slot).toBe("hero_avatar");

    const saved = (await call("POST", "projects", project)).data;
    expect(
      await status("PUT", `media/projects/${saved.id}/gallery`, {
        asset_ids: [asset.id],
      }),
    ).toBe(200);
    expect(await site.loadMediaAssignments()).toHaveLength(1); // draft hidden
    await call("POST", `projects/${saved.id}/publish`);
    expect((await site.loadProject("demo"))?.thumbnail).toEqual({
      src: asset.url,
      alt: "Portrait",
    });
    expect((await call("GET", `media/${asset.id}`)).data.usage).toHaveLength(2);
    expect(await status("DELETE", `media/${asset.id}`)).toBe(409);

    const replaced = await call(
      "PUT",
      `media/${asset.id}/file`,
      await imageForm(300),
    );
    expect(replaced.data.width).toBe(300);
    expect(del).toHaveBeenCalledWith(asset.url);
    const file = await call("GET", `media/${asset.id}/file`);
    expect(file.response.headers.get("location")).toBe(replaced.data.url);

    await call("PUT", `media/projects/${saved.id}/gallery`, { asset_ids: [] });
    await call("DELETE", "media/assignments/hero_avatar");
    expect(await status("DELETE", `media/${asset.id}`)).toBe(204);
  });

  it("deletes the original and intermediate blobs during overlapping replacements", async () => {
    const { data: asset } = await call(
      "POST",
      "media",
      await imageForm(200, "Portrait"),
    );
    const fileRoute = `media/${asset.id}/file`;
    vi.mocked(del).mockClear();

    const firstUploadStarted = Promise.withResolvers<void>();
    const releaseFirstUpload = Promise.withResolvers<void>();
    const putBlob = vi.mocked(put);
    const upload = putBlob.getMockImplementation()!;
    const firstImage = await imageForm(300);
    const secondImage = await imageForm(400);
    putBlob.mockImplementationOnce(async (...args) => {
      firstUploadStarted.resolve();
      await releaseFirstUpload.promise;
      return upload(...args);
    });

    const first = call("PUT", fileRoute, firstImage);
    let second;
    try {
      await Promise.race([
        firstUploadStarted.promise,
        first.then(({ response }) => {
          throw new Error(
            `First replacement ended before uploading (${response.status}).`,
          );
        }),
      ]);
      second = await call("PUT", fileRoute, secondImage);
    } finally {
      releaseFirstUpload.resolve();
      await first;
    }

    const final = await first;
    expect(second.response.status).toBe(200);
    expect(second.data.width).toBe(400);
    expect(final.response.status).toBe(200);
    expect(final.data.width).toBe(300);
    expect(
      (await call("GET", fileRoute)).response.headers.get("location"),
    ).toBe(final.data.url);
    expect(del).toHaveBeenCalledTimes(2);
    expect(del).toHaveBeenNthCalledWith(1, asset.url);
    expect(del).toHaveBeenNthCalledWith(2, second.data.url);
  });

  it("removes the uploaded replacement when the transaction fails", async () => {
    const { data: asset } = await call(
      "POST",
      "media",
      await imageForm(200, "Portrait"),
    );
    const file = (await imageForm(300)).get("file") as File;
    const putBlob = vi.mocked(put);
    putBlob.mockClear();
    vi.mocked(del).mockClear();
    const error = new Error("Replacement commit failed");
    const transaction = vi
      .spyOn(db(), "runTransaction")
      .mockRejectedValueOnce(error);

    try {
      await expect(replaceMedia(asset.id, file)).rejects.toBe(error);
    } finally {
      transaction.mockRestore();
    }

    expect(putBlob).toHaveBeenCalledTimes(1);
    const uploaded = await putBlob.mock.results[0].value;
    expect(del).toHaveBeenCalledExactlyOnceWith(uploaded.url);
    const fileRoute = `media/${asset.id}/file`;
    expect(
      (await call("GET", fileRoute)).response.headers.get("location"),
    ).toBe(asset.url);
  });

  it("returns 404 before uploading a replacement for a missing asset", async () => {
    vi.mocked(put).mockClear();
    const missingId = "00000000-0000-0000-0000-000000000000";
    expect(
      await status("PUT", `media/${missingId}/file`, await imageForm()),
    ).toBe(404);
    expect(put).not.toHaveBeenCalled();
  });
});

describe("contact", () => {
  const message = {
    name: "Ada",
    email: "ada@example.test",
    message: "Hello from the emulator test.",
  };
  const send = (body: unknown, key: string) =>
    contact(
      new NextRequest(`${ORIGIN}/api/contact`, {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: ORIGIN,
          "content-type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(body),
      }),
    );

  it("stores the message before notifying the owner and notifies once per key", async () => {
    const config = {
      apiKey: "synthetic-test-key",
      from: "sender@example.test",
      to: "owner@example.test",
    };
    vi.mocked(getContactConfig).mockReturnValue(config);
    vi.mocked(sendContactEmail).mockImplementation(async () => {
      expect((await call("GET", "messages")).data).toEqual([
        expect.objectContaining(message),
      ]);
      return { accepted: true };
    });
    try {
      const key = "notification-test-key";
      const first = await send(message, key);
      expect(first.status).toBe(202);
      expect(await first.json()).toEqual({
        accepted: true,
        stored: true,
        notification: "accepted",
      });
      const retry = await send(message, key);
      expect(retry.status).toBe(202);
      expect(await retry.json()).toMatchObject({ notification: "accepted" });
      expect(sendContactEmail).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining(message),
        config,
        fetch,
        expect.any(String),
      );
    } finally {
      vi.mocked(getContactConfig).mockReset();
      vi.mocked(sendContactEmail).mockReset();
    }
  });

  it("retries a notification after a temporary provider failure", async () => {
    const config = {
      apiKey: "synthetic-test-key",
      from: "sender@example.test",
      to: "owner@example.test",
    };
    const notify = vi.mocked(sendContactEmail);
    vi.mocked(getContactConfig).mockReturnValue(config);
    notify
      .mockRejectedValueOnce(new Error("Temporary network failure"))
      .mockResolvedValueOnce({ accepted: true });

    try {
      const key = "notification-retry-key";
      const first = await send(message, key);
      expect(first.status).toBe(202);
      expect(await first.json()).toMatchObject({ notification: "accepted" });
      expect(notify).toHaveBeenCalledTimes(2);
      const retry = await send(message, key);
      expect(retry.status).toBe(202);
      expect(await retry.json()).toMatchObject({ notification: "accepted" });
      expect(notify).toHaveBeenCalledTimes(2);
      const firstKey = notify.mock.calls[0][3];
      expect(firstKey).toEqual(expect.any(String));
      expect(notify.mock.calls[1][3]).toBe(firstKey);
      expect((await call("GET", "messages")).data).toEqual([
        expect.objectContaining({
          ...message,
          notification_status: "accepted",
        }),
      ]);
    } finally {
      vi.mocked(getContactConfig).mockReset();
      notify.mockReset();
    }
  });

  it("preserves acceptance when a concurrent notification attempt fails later", async () => {
    const config = {
      apiKey: "synthetic-test-key",
      from: "sender@example.test",
      to: "owner@example.test",
    };
    const started = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<{ accepted: boolean }>();
    const notify = vi.mocked(sendContactEmail);
    vi.mocked(getContactConfig).mockReturnValue(config);
    notify
      .mockImplementationOnce(() => {
        started.resolve();
        return delayed.promise;
      })
      .mockResolvedValueOnce({ accepted: true });

    const key = "concurrent-notification-key";
    const first = send(message, key);
    try {
      await started.promise;
      const retry = await send(message, key);
      expect(retry.status).toBe(202);
      expect(await retry.json()).toMatchObject({ notification: "accepted" });

      delayed.resolve({ accepted: false });
      const response = await first;
      expect(response.status).toBe(202);
      expect(await response.json()).toMatchObject({ notification: "accepted" });
      expect(notify).toHaveBeenCalledTimes(2);
      expect(notify.mock.calls[0][3]).toEqual(expect.any(String));
      expect(notify.mock.calls[1][3]).toBe(notify.mock.calls[0][3]);
      expect((await call("GET", "messages")).data).toEqual([
        expect.objectContaining({
          ...message,
          notification_status: "accepted",
        }),
      ]);
    } finally {
      delayed.resolve({ accepted: false });
      await first;
      vi.mocked(getContactConfig).mockReset();
      notify.mockReset();
    }
  });

  it("stores once per key, limits senders and lets the owner manage", async () => {
    const key = "0123456789abcdef";
    expect((await send(message, key)).status).toBe(202);
    expect((await send(message, key)).status).toBe(202);
    expect((await call("GET", "messages")).data).toHaveLength(1);
    for (let i = 1; i < 5; i++)
      expect((await send(message, `${key}${i}`)).status).toBe(202);
    expect((await send(message, `${key}-last`)).status).toBe(429);

    const [first] = (await call("GET", "messages?search=ADA")).data;
    expect((await call("GET", "overview")).data.messages_unread).toBe(5);
    expect(await status("PATCH", `messages/${first.id}`, { read: true })).toBe(
      200,
    );
    expect((await call("GET", "messages?read=true")).data).toHaveLength(1);
    expect(await status("DELETE", `messages/${first.id}`)).toBe(204);
  });

  it("deduplicates a contact request with a namespaced idempotency key", async () => {
    const key = "contact:0123456789abcdef";
    expect((await send(message, key)).status).toBe(202);
    expect((await send(message, key)).status).toBe(202);
    expect((await call("GET", "messages")).data).toEqual([
      expect.objectContaining(message),
    ]);
  });
});
