import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { api } from "@/lib/api";

export function Login({ passwordSet, onSignedIn }: { passwordSet: boolean; onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // The field is read on submit, so whatever a password manager put in it counts.
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    setPending(true);
    setError(null);
    try {
      await api.login(password);
      onSignedIn();
    } catch (err) {
      const text = (err as Error).message;
      setError(text === "wrong password" ? "That password isn't right." : `${text[0]?.toUpperCase()}${text.slice(1)}`);
      setPending(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-xs flex-col justify-center gap-6 p-4">
      <h1 className="text-2xl font-semibold">Atlas</h1>
      {passwordSet ? (
        <form onSubmit={submit} className="flex flex-col gap-3">
          {/* Lets password managers save the entry under a name. */}
          <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
          <label htmlFor="password" className="text-sm font-medium">
            Password
          </label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            aria-invalid={error !== null}
            aria-describedby={error ? "login-error" : undefined}
          />
          {error && (
            <p id="login-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      ) : (
        <Notice tone="warn">
          No admin password is set, so sign-in is off. Add <code className="font-mono">ATLAS_PASSWORD_HASH</code> to{" "}
          <code className="font-mono">atlas.env</code>, then run <code className="font-mono">docker compose up -d</code>.
        </Notice>
      )}
    </main>
  );
}
