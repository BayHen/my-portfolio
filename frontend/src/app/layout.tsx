import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteChrome } from "@/components/layout/site-chrome";
import { ThemeProvider } from "@/components/layout/theme-provider";
import "@/styles/globals.css";
import { pageMetadata, withMediaOpenGraph } from "@/lib/seo";
import { loadProfile, loadSocialLinks } from "@/lib/portfolio-api";

// Content edited in the Firebase console shows up within a minute.
export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  // A sample or missing profile must not present an unverified job title.
  const profile = await loadProfile().catch(() => null);
  const role = profile && !profile.placeholder ? profile.headline : null;
  return withMediaOpenGraph(
    pageMetadata(
      role ? `DEVFOLIO | ${role}` : "DEVFOLIO | Portfolio",
      role
        ? `Portfolio DEVFOLIO: giới thiệu, dự án và thông tin liên hệ của ${role}.`
        : "Portfolio DEVFOLIO: giới thiệu, dự án và thông tin liên hệ.",
      "/",
    ),
  );
}

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  let links = [] as Awaited<ReturnType<typeof loadSocialLinks>>;
  try {
    links = await loadSocialLinks();
  } catch {
    /* Keep the shell available if the API is down. */
  }
  return (
    <html lang="vi" suppressHydrationWarning>
      <body>
        <noscript>
          <style>
            {".reveal{opacity:1!important;transform:none!important}"}
          </style>
        </noscript>
        <ThemeProvider>
          <a href="#main-content" className="skip-link">
            Bỏ qua điều hướng
          </a>
          <SiteChrome links={links}>{children}</SiteChrome>
        </ThemeProvider>
      </body>
    </html>
  );
}
