import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { adminSession } from "@/lib/admin-server";
import { LoginForm } from "@/components/admin/login-form";

export const metadata: Metadata = {
  title: "Đăng nhập quản trị | DEVFOLIO",
  robots: { index: false, follow: false },
};

export default async function LoginPage() {
  // A signed-in administrator has nothing to do here; a session outage must not hide the form.
  if (await adminSession().catch(() => null)) redirect("/admin");
  return (
    <div className="hero-glow">
      <main
        id="main-content"
        className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-16"
      >
        <p className="text-accent font-mono text-xs tracking-[.2em] uppercase">
          DEVFOLIO / ADMIN
        </p>
        <h1 className="mt-5 text-4xl font-semibold tracking-tight">
          Đăng nhập quản trị
        </h1>
        <p className="text-muted mt-3">
          Chỉ tài khoản đã được cấp quyền mới có thể truy cập.
        </p>
        <LoginForm />
      </main>
    </div>
  );
}
