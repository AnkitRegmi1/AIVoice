"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button } from "@/components/Button";
import { Logo } from "@/components/Logo";
import { Mascot } from "@/components/Mascot";

const ERRORS: Record<string, string> = {
  AccessDenied: "That account does not have access to this dashboard.",
  CredentialsSignin: "The email or password is wrong.",
  TooManyAttempts: "Too many wrong passwords. Wait 15 minutes, then try again.",
  Unavailable: "Sign-in is not working right now because the database cannot be reached. Try again in a moment.",
};

function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const searchParams = useSearchParams();
  const errorCode = searchParams.get("error");
  const error = errorCode ? ERRORS[errorCode] ?? "Could not sign in. Please try again." : null;
  const callbackUrl = searchParams.get("callbackUrl") ?? "/";

  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setLoading(true);
        // Redirects either way; failures come back here with ?error=.
        await signIn("credentials", { email, password, callbackUrl });
      }}
    >
      {error ? <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 font-medium text-danger">{error}</p> : null}
      <div>
        <label htmlFor="email" className="mb-1.5 block font-medium">Email</label>
        <input id="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="input" required autoComplete="email" />
      </div>
      <div>
        <label htmlFor="password" className="mb-1.5 block font-medium">Password</label>
        <input id="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="input" required autoComplete="current-password" />
      </div>
      <Button type="submit" variant="primary" disabled={loading} className="w-full">{loading ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Logo /></div>
        <Mascot className="relative mx-auto -mb-2 h-28" />
        <div className="rounded-panel border border-line bg-surface p-6 sm:p-7">
          <h1 className="text-title">Sign in</h1>
          <p className="mb-6 mt-0.5 text-muted">See your calls and bookings.</p>
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
