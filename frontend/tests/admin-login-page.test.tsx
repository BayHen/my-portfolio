import { cleanup, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { afterEach, expect, it, vi } from "vitest";
import LoginPage from "@/app/admin/login/page";
import { adminSession } from "@/lib/admin-server";

vi.mock("@/lib/admin-server", () => ({ adminSession: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: vi.fn() }));

const session = vi.mocked(adminSession);
const redirectTo = vi.mocked(redirect);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("redirects a signed-in administrator to the dashboard", async () => {
  session.mockResolvedValue({
    uid: "test-admin",
    email: "admin@example.test",
    expires_at: "2030-01-01T00:00:00.000Z",
    csrf_token: "test-csrf",
    id: "test-session",
  });
  const redirectSignal = new Error("Redirect requested");
  redirectTo.mockImplementation(() => {
    throw redirectSignal;
  });

  await expect(LoginPage()).rejects.toBe(redirectSignal);
  expect(redirectTo).toHaveBeenCalledExactlyOnceWith("/admin");
});

it("shows the login form when the session is missing or invalid", async () => {
  session.mockResolvedValue(null);

  render(await LoginPage());

  expect(screen.getByLabelText("Email")).toBeInTheDocument();
  expect(screen.getByLabelText("Mật khẩu")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(redirectTo).not.toHaveBeenCalled();
});

it("shows the login form when session lookup fails", async () => {
  session.mockRejectedValue(new Error("Session service unavailable"));

  render(await LoginPage());

  expect(screen.getByRole("button", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(redirectTo).not.toHaveBeenCalled();
});
