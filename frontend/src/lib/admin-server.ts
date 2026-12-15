import "server-only";
import { cookies } from "next/headers";
import { COOKIE_NAME, getSession } from "@/lib/server/auth";

/** The signed-in administrator, or null. */
export const adminSession = async () =>
  getSession((await cookies()).get(COOKIE_NAME)?.value);
