import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { generateMetadata } from "@/app/layout";
import HomePage from "@/app/page";
import { profile } from "@/content/profile";
import { loadMediaAssignments, loadProfile } from "@/lib/portfolio-api";

vi.mock("@/lib/portfolio-api", () => ({
  loadProfile: vi.fn(),
  loadProjects: vi.fn().mockResolvedValue([]),
  loadTechnologies: vi.fn().mockResolvedValue([]),
  loadMediaAssignments: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/components/shared/reveal", () => ({
  Reveal: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

afterEach(cleanup);

it("draws the inset avatar ring over the configured image", async () => {
  vi.mocked(loadMediaAssignments).mockResolvedValueOnce([
    {
      slot: "hero_avatar",
      project_id: null,
      project_slug: null,
      position: 0,
      asset: {
        id: "test-avatar",
        url: "/example-avatar.png",
        alt: "Example avatar",
      },
    },
  ]);
  render(await HomePage());

  const image = screen.getByRole("img", { name: "Example avatar" });
  const overlay = image.nextElementSibling;
  expect(overlay).toHaveAttribute("aria-hidden", "true");
  expect(overlay).toHaveClass(
    "absolute",
    "inset-0",
    "rounded-full",
    "ring-8",
    "ring-inset",
    "pointer-events-none",
  );
});

it("does not display a fallback job title when the profile is missing", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(null);
  render(await HomePage());

  expect(screen.getByText("Nội dung đang cập nhật.")).toBeInTheDocument();
  expect(
    screen.queryByText(/Python Backend \/ Full-stack Developer/),
  ).toBeNull();
});

it("omits the sample job title and bio for a sample profile", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(profile);
  render(await HomePage());

  expect(screen.queryByText(profile.headline, { exact: false })).toBeNull();
  expect(screen.queryByText(profile.bio, { exact: false })).toBeNull();
});

it("shows the published profile headline and bio", async () => {
  const published = {
    ...profile,
    name: "Example Developer",
    headline: "Application Developer",
    bio: "Synthetic profile for the home page test.",
    placeholder: false,
  };
  vi.mocked(loadProfile).mockResolvedValueOnce(published);
  render(await HomePage());

  expect(
    screen.getByText(`${published.headline}. ${published.bio}`),
  ).toBeVisible();
});

it("does not advertise a default job title in home page metadata for a sample profile", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(profile);

  const metadata = await generateMetadata();

  expect(JSON.stringify(metadata)).not.toMatch(/Python Backend \/ Full-stack/);
});
