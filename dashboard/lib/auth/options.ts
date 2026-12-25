import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import { isAllowed, verifyPassword } from "@/lib/auth/access";
import { getClinicTenantId } from "@/lib/auth/clinic-tenant";
import { saveGoogleTokens } from "@/features/calendar/google-connection";

/**
 * Sessions issued under older sign-in rules (any email, password "demo") last 30 days and carry no
 * version, so they are refused. Raise this to sign everyone out.
 */
export const SESSION_VERSION = 2;

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        // Check the password even for unknown emails, so timing does not reveal who has access.
        const passwordMatches = await verifyPassword(credentials?.password ?? "", process.env.DASHBOARD_PASSWORD_HASH);
        const email = credentials?.email?.trim().toLowerCase();
        return email && passwordMatches && isAllowed(email) ? { id: email, email } : null;
      },
    }),
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      authorization: {
        params: {
          access_type: "offline",
          prompt: "consent",
          scope: "https://www.googleapis.com/auth/calendar.events openid email profile",
        },
      },
    }),
  ],
  callbacks: {
    /** Runs before any session or calendar token is stored. */
    async signIn({ account, profile, user }) {
      if (account?.provider !== "google") return isAllowed(user.email);
      const verified = (profile as { email_verified?: boolean } | undefined)?.email_verified === true;
      if (!verified || !isAllowed(profile?.email)) return false;
      if (account.refresh_token) await saveGoogleTokens(getClinicTenantId(), account.refresh_token);
      return true;
    },
    async jwt({ token, user }) {
      if (user) token.version = SESSION_VERSION;
      return token;
    },
    async session({ session, token }) {
      session.version = token.version;
      return session;
    },
  },
  pages: { signIn: "/login", error: "/login" },
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
};
