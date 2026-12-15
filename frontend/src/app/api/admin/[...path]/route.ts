import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { adminApi } from "@/lib/server/admin-api";
import {
  COOKIE_NAME,
  SESSION_SECONDS,
  getSession,
  login,
  logout,
} from "@/lib/server/auth";
import { AppError } from "@/lib/server/errors";
import { isFirebaseConfigured } from "@/lib/server/firebase";
import { loginSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";

type Context = { params: Promise<{ path: string[] }> };

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/",
};

const failure = (
  status: number,
  code: string,
  message: string,
  requestId: string = crypto.randomUUID(),
) =>
  NextResponse.json(
    { error: { code, message, request_id: requestId } },
    { status, headers: { "X-Request-ID": requestId } },
  );

function sameOrigin(request: NextRequest) {
  const protocol =
    request.headers.get("x-forwarded-proto") ||
    request.nextUrl.protocol.slice(0, -1);
  try {
    const origin = new URL(request.headers.get("origin") || "");
    return (
      origin.host === request.headers.get("host") &&
      origin.protocol === `${protocol}:`
    );
  } catch {
    return false;
  }
}

async function handle(request: NextRequest, path: string[]) {
  const write = !["GET", "HEAD"].includes(request.method);
  const route = path.join("/");

  if (route === "login" && request.method === "POST") {
    const data = loginSchema.parse(await request.json());
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const result = await login(data.email, data.password, ip);
    const response = NextResponse.json({
      email: result.email,
      csrf_token: result.csrf_token,
    });
    response.cookies.set(COOKIE_NAME, result.cookie, {
      ...cookieOptions,
      maxAge: SESSION_SECONDS,
    });
    return response;
  }

  const session = await getSession(request.cookies.get(COOKIE_NAME)?.value);
  if (!session) return failure(401, "unauthorized", "Authentication required.");
  if (write && request.headers.get("x-csrf-token") !== session.csrf_token)
    return failure(403, "csrf_failed", "Invalid CSRF token.");

  if (route === "session" && request.method === "GET") {
    const { email, expires_at, csrf_token } = session;
    return NextResponse.json({ email, expires_at, csrf_token });
  }
  if (route === "logout" && request.method === "POST") {
    await logout(session);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(COOKIE_NAME, "", { ...cookieOptions, maxAge: 0 });
    return response;
  }

  const result = await adminApi({
    method: request.method,
    path,
    query: request.nextUrl.searchParams,
    body: () => request.json(),
    form: () => request.formData(),
  });
  if ("redirect" in result) return NextResponse.redirect(result.redirect);
  // Public pages are cached: publish, edit and delete must show up at once.
  if (write) revalidatePath("/", "layout");
  return result.status === 204
    ? new NextResponse(null, { status: 204 })
    : NextResponse.json(result.data, { status: result.status });
}

async function route(request: NextRequest, context: Context) {
  if (!isFirebaseConfigured())
    return failure(503, "not_configured", "Backend chưa được cấu hình.");
  if (!["GET", "HEAD"].includes(request.method) && !sameOrigin(request))
    return failure(403, "forbidden", "Nguồn gửi không hợp lệ.");
  if (Number(request.headers.get("content-length") || 0) > 4_500_000)
    return failure(413, "payload_too_large", "Nội dung quá lớn.");
  let response: NextResponse;
  try {
    response = await handle(request, (await context.params).path);
  } catch (error) {
    if (error instanceof AppError)
      response = failure(error.status, error.code, error.message);
    else if (error instanceof ZodError || error instanceof SyntaxError)
      response = failure(422, "validation_error", "Dữ liệu không hợp lệ.");
    else {
      const requestId = crypto.randomUUID();
      console.error("admin request failed", requestId, error);
      response = failure(
        503,
        "unavailable",
        "Không thể kết nối dữ liệu.",
        requestId,
      );
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const GET = route;
export const POST = route;
export const PUT = route;
export const PATCH = route;
export const DELETE = route;
