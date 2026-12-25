"use client";

import { LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import { Button } from "@/components/Button";

export function SignOutButton() {
  return (
    <Button variant="quiet" compact onClick={() => signOut({ callbackUrl: "/login" })}>
      <LogOut aria-hidden size={16} /> Sign out
    </Button>
  );
}
