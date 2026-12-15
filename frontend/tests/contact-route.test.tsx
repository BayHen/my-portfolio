// @vitest-environment node

import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/contact/route";

vi.mock("@/lib/server/firebase", () => import("@/lib/firebase-config"));
vi.mock("@/lib/server/contact", () => ({ storeContact: vi.fn() }));

beforeEach(() => {
  vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "");
  vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
  vi.stubEnv("RESEND_API_KEY", "synthetic-test-key");
  vi.stubEnv("CONTACT_FROM_EMAIL", "sender@example.test");
  vi.stubEnv("CONTACT_TO_EMAIL", "owner@example.test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const allowedKey = `!${"x".repeat(198)}~`;

it.each([
  ["allowed key at the length limit", allowedKey, allowedKey],
  [
    "key above the length limit",
    "x".repeat(201),
    "84a0678c90937f5dcf9994d5866668da6b995109c8ad845410559b48a4ecafed",
  ],
  [
    "key with a space",
    "retry key",
    "58b16d1e9db3f335aba7d276e66c13e40cfaf04b763a02b1999026d4a4e26c95",
  ],
  [
    "key with a non-ASCII character",
    "caf\u00e9",
    "850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e",
  ],
  ["missing key", null, null],
])(
  "sets the local email provider header for a %s",
  async (_, key, expected) => {
    const provider = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ id: "test-email" }));
    vi.stubGlobal("fetch", provider);

    const origin = "http://localhost:3000";
    const headers = new Headers({
      host: "localhost:3000",
      origin,
      "content-type": "application/json",
    });
    if (key !== null) headers.set("Idempotency-Key", key);

    const response = await POST(
      new NextRequest(`${origin}/api/contact`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Ada",
          email: "ada@example.test",
          message: "Hello from the local contact test.",
        }),
      }),
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true });
    expect(provider).toHaveBeenCalledExactlyOnceWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" }),
    );
    const providerHeaders = new Headers(provider.mock.calls[0][1]?.headers);
    expect(providerHeaders.get("Idempotency-Key")).toBe(expected);
  },
);
