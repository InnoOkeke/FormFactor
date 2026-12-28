import { NextResponse, type NextRequest } from "next/server";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";

const PROTECTED_PREFIXES = ["/dashboard", "/projects", "/settings"];

/**
 * Next.js 16 Proxy (Node.js runtime — supported natively on Amplify Gen 3 for Next.js >= 16.2).
 * - Propagates correlation x-request-id.
 * - Validates and refreshes Amplify Gen 3 rolling session cookies via setCookies.
 * - Redirects unauthenticated visitors away from protected engineering workspace routes.
 */
export async function proxy(request: NextRequest) {
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();
  const response = NextResponse.next();
  response.headers.set("X-Request-Id", requestId);

  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!backendUrl || !publishableKey) {
    return response;
  }

  const pathname = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!isProtected) {
    return response;
  }

  try {
    const auth = createServerAuth({
      baseUrl: `${backendUrl}/auth`,
      publishableKey,
      cookies: request.cookies,
      setCookies: (cookiesToSet) => {
        for (const c of cookiesToSet) {
          response.cookies.set(c.name, c.value, c.options);
        }
      },
    });

    const { data, error } = await auth.getSession();
    if (error || !data?.session?.user) {
      const loginUrl = new URL("/auth", request.url);
      loginUrl.searchParams.set("mode", "signin");
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
  } catch {
    // If backend is transiently unreachable during navigation, allow page to render its real error banner
    return response;
  }

  return response;
}

export const config = {
  matcher: ["/dashboard/:path*", "/projects/:path*", "/settings/:path*"],
};
