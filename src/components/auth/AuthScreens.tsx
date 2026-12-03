"use client";

import React, { useState } from "react";
import { Loader2, LogOut, MailCheck, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { friendlyAuthError, useAuth } from "./AuthProvider";

type Mode = "signin" | "signup" | "reset";

export function SignInCard() {
  const { signIn, signUp, resetPassword, signInWithGoogle } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === "signup" && password.length < 8) {
      setError("Please choose a password with at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signin") await signIn(email, password);
      else if (mode === "signup") await signUp(email, password);
      else {
        await resetPassword(email);
        setNotice("If an account exists for that email, a password reset link is on its way.");
      }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  // Google accounts are already verified; the same access rules (allow-list, institutions) apply.
  const google = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  return (
    <div className="max-w-sm mx-auto space-y-6">
      <div className="space-y-1 text-center">
        <h2 className="text-2xl font-bold font-headline text-slate-800">
          {mode === "signin" ? "Sign in" : mode === "signup" ? "Create an account" : "Reset password"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {mode === "reset" ? "We'll email you a link to choose a new password." : "TestMaker is invite-only. Use the email you were invited with."}
        </p>
      </div>

      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="auth-email">Email</Label>
          <Input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {mode !== "reset" && (
          <div className="space-y-2">
            <Label htmlFor="auth-password">Password</Label>
            <Input
              id="auth-password"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              required
              minLength={mode === "signup" ? 8 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}

        <Button type="submit" className="w-full rounded-full" disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
        </Button>
      </form>

      {mode !== "reset" && (
        <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-slate-200" />
            or
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <Button type="button" variant="outline" className="w-full rounded-full" onClick={google} disabled={busy}>
            <GoogleIcon /> Continue with Google
          </Button>
        </>
      )}

      <div className="flex flex-col items-center gap-2 text-sm">
        {mode === "signin" ? (
          <>
            <button type="button" className="text-primary hover:underline" onClick={() => switchMode("signup")}>
              New here? Create an account
            </button>
            <button type="button" className="text-muted-foreground hover:underline" onClick={() => switchMode("reset")}>
              Forgot your password?
            </button>
          </>
        ) : (
          <button type="button" className="text-primary hover:underline" onClick={() => switchMode("signin")}>
            Back to sign in
          </button>
        )}
      </div>
    </div>
  );
}

export function VerifyEmailCard() {
  const { user, resendVerification, refreshVerification, signOut } = useAuth();
  const [busy, setBusy] = useState<"check" | "resend" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const check = async () => {
    setBusy("check");
    setMessage(null);
    try {
      const verified = await refreshVerification();
      if (!verified) setMessage("Not verified yet. Click the link in the email, then try again.");
    } catch (err) {
      setMessage(friendlyAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  const resend = async () => {
    setBusy("resend");
    setMessage(null);
    try {
      await resendVerification();
      setMessage("Verification email sent.");
    } catch (err) {
      setMessage(friendlyAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-sm mx-auto space-y-5 text-center">
      <MailCheck className="h-12 w-12 mx-auto text-primary" />
      <div className="space-y-1">
        <h2 className="text-2xl font-bold font-headline text-slate-800">Verify your email</h2>
        <p className="text-sm text-muted-foreground">
          We sent a verification link to <span className="font-medium text-slate-700">{user?.email}</span>. Click it, then continue.
        </p>
      </div>
      {message && <p className="text-sm text-slate-600">{message}</p>}
      <div className="flex flex-col gap-2">
        <Button className="rounded-full" onClick={check} disabled={busy !== null}>
          {busy === "check" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          I&apos;ve verified my email
        </Button>
        <Button variant="outline" className="rounded-full" onClick={resend} disabled={busy !== null}>
          {busy === "resend" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Resend email
        </Button>
        <Button variant="ghost" className="rounded-full" onClick={signOut}>
          <LogOut className="h-4 w-4 mr-2" /> Use a different account
        </Button>
      </div>
    </div>
  );
}

export function AccessProblemCard({ message, retry }: { message: string; retry?: () => void }) {
  const { user, signOut } = useAuth();
  return (
    <div className="max-w-sm mx-auto space-y-5 text-center">
      <ShieldAlert className="h-12 w-12 mx-auto text-rose-500" />
      <div className="space-y-1">
        <h2 className="text-2xl font-bold font-headline text-slate-800">No access</h2>
        <p className="text-sm text-muted-foreground">{message}</p>
        {user?.email && <p className="text-xs text-muted-foreground">Signed in as {user.email}</p>}
      </div>
      <div className="flex flex-col gap-2">
        {retry && (
          <Button className="rounded-full" onClick={retry}>
            Try again
          </Button>
        )}
        <Button variant="outline" className="rounded-full" onClick={signOut}>
          <LogOut className="h-4 w-4 mr-2" /> Sign out
        </Button>
      </div>
    </div>
  );
}

export function FullCardSpinner() {
  return (
    <div className="flex justify-center py-16">
      <Loader2 className="h-8 w-8 text-primary animate-spin" />
    </div>
  );
}

/** Google's "G" mark (brand colours), for the sign-in button. */
function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="h-4 w-4 mr-2" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 2.9-2.2 5.4-4.7 7.1l7.6 5.9c4.4-4.1 6.9-10.1 6.9-17.5z" />
      <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
