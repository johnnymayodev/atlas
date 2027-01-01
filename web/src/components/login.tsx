import { type FormEvent, useState } from "react";
import { Brand } from "@/components/brand";
import { StartScreen } from "@/components/start-screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { api } from "@/lib/api";

const MIN_PASSWORD_LENGTH = 12;

export function Login({ passwordSet, onSignedIn }: { passwordSet: boolean; onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // The fields are read on submit, so whatever a password manager put in them counts.
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    if (!passwordSet) {
      const confirm = String(form.get("confirm") ?? "");
      if (password.length < MIN_PASSWORD_LENGTH) {
        setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
        return;
      }
      if (password !== confirm) {
        setError("Those passwords don't match.");
        return;
      }
    }
    setPending(true);
    setError(null);
    try {
      if (passwordSet) await api.login(password);
      else await api.setupPassword(password);
      onSignedIn();
    } catch (err) {
      const text = (err as Error).message;
      setError(text === "wrong password" ? "That password isn't right." : `${text[0]?.toUpperCase()}${text.slice(1)}`);
      setPending(false);
    }
  };

  return (
    <StartScreen>
      <Brand className="text-xl" />
      {!passwordSet && (
        <p className="mt-2 text-sm text-muted-foreground">Create an admin password to finish setting up Atlas.</p>
      )}
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        {/* Lets password managers save the entry under a name. */}
        <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
        <label htmlFor="password" className="text-sm font-medium">
          {passwordSet ? "Password" : "Admin password"}
        </label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete={passwordSet ? "current-password" : "new-password"}
          minLength={passwordSet ? undefined : MIN_PASSWORD_LENGTH}
          autoFocus
          required
          aria-invalid={error !== null}
          aria-describedby={[!passwordSet && "password-rule", error && "login-error"].filter(Boolean).join(" ") || undefined}
        />
        {!passwordSet && (
          <>
            <p id="password-rule" className="-mt-1 text-xs text-muted-foreground">
              At least {MIN_PASSWORD_LENGTH} characters.
            </p>
            <label htmlFor="confirm" className="text-sm font-medium">
              Confirm password
            </label>
            <Input
              id="confirm"
              name="confirm"
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              required
              aria-invalid={error !== null}
              aria-describedby={error ? "login-error" : undefined}
            />
          </>
        )}
        {error && (
          <Notice id="login-error" tone="bad" role="alert">
            {error}
          </Notice>
        )}
        <Button type="submit" className="mt-2" disabled={pending}>
          {passwordSet ? (pending ? "Signing in…" : "Sign in") : pending ? "Saving…" : "Create password"}
        </Button>
      </form>
    </StartScreen>
  );
}
