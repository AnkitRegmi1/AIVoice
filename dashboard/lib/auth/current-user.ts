import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { isAdmin, isAllowed } from "@/lib/auth/access";
import { authOptions, SESSION_VERSION } from "@/lib/auth/options";
import { getClinicTenantId } from "@/lib/auth/clinic-tenant";

export interface CurrentUser {
  email: string;
  isAdmin: boolean;
  tenantId: number;
}

/** Access is checked again on every request, so removing someone from ALLOWED_EMAILS takes effect at once. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email || session.version !== SESSION_VERSION || !isAllowed(email)) return null;
  return { email, isAdmin: isAdmin(email), tenantId: getClinicTenantId() };
}

/** For pages: sends visitors to sign in and brings them back afterwards. */
export async function requireUser(path: string): Promise<CurrentUser> {
  return (await getCurrentUser()) ?? redirect(`/login?callbackUrl=${encodeURIComponent(path)}`);
}

type Handler<Context> = (request: Request, user: CurrentUser, context: Context) => Promise<Response>;

/** For API routes: 401 without access, and a logged 500 instead of a fake success when something breaks. */
export function withUser<Context>(handler: Handler<Context>) {
  return async (request: Request, context: Context): Promise<Response> => {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
      return await handler(request, user, context);
    } catch (err) {
      console.error(`${request.method} ${new URL(request.url).pathname} failed`, err);
      return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
    }
  };
}
