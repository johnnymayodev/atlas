import { sentence } from "@/lib/status";
import { type FormEvent, useState } from "react";
import { Brand } from "@/components/brand";
import { StartScreen } from "@/components/start-screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { api } from "@/lib/api";

const MIN_PASSWORD_LENGTH = 12;

const WRONG = "That password isn't right.";

export function Login({ passwordSet, onSignedIn }: { passwordSet: boolean; onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // The field the message is about. Only that one is marked, and it gets the keyboard.
  const [wrong, setWrong] = useState<"password" | "confirm">("password");
  const fail = (field: "password" | "confirm", text: string) => {
    setWrong(field);
    setError(text);
    document.getElementById(field)?.focus();
  };

  // The fields are read on submit, so whatever a password manager put in them counts.
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    if (!password) {
      fail("password", passwordSet ? "Enter your password." : "Enter a password.");
      return;
    }
    if (!passwordSet) {
      const confirm = String(form.get("confirm") ?? "");
      if (password.length < MIN_PASSWORD_LENGTH) {
        fail("password", `Use at least ${MIN_PASSWORD_LENGTH} characters.`);
        return;
      }
      if (password !== confirm) {
        fail("confirm", "Those passwords don't match.");
        return;
      }
    }
    setPending(true);
    setWrong("password");
    setError(null);
    try {
      if (passwordSet) await api.login(password);
      else await api.setupPassword(password);
      onSignedIn();
    } catch (err) {
      const text = (err as Error).message;
      setPending(false);
      // After the button is back on, or the focus would be lost with it.
      setTimeout(() => fail("password", text === "wrong password" ? WRONG : sentence(text) || "Couldn't sign in."));
    }
  };

  return (
    <StartScreen>
      <Brand className="text-xl" />
      {!passwordSet && (
        <p className="mt-2 text-sm text-muted-foreground">Create an admin password. After that, you can turn on updates for your containers.</p>
      )}
      <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-3">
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
          aria-invalid={error !== null && wrong === "password"}
          aria-describedby={[!passwordSet && "password-rule", error && wrong === "password" && "login-error"].filter(Boolean).join(" ") || undefined}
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
              aria-invalid={error !== null && wrong === "confirm"}
              aria-describedby={error && wrong === "confirm" ? "login-error" : undefined}
            />
          </>
        )}
        {error && (
          <Notice id="login-error" tone="bad" role="alert">
            {error}
          </Notice>
        )}
        {passwordSet && error === WRONG && (
          <p className="text-xs text-muted-foreground">
            Forgot it? You can set a new one on the server with <code className="font-mono">ATLAS_PASSWORD_HASH</code>. The setup guide shows how,
            under "Forgot the admin password".
          </p>
        )}
        <Button type="submit" className="mt-2" disabled={pending}>
          {passwordSet ? (pending ? "Signing in…" : "Sign in") : pending ? "Saving…" : "Create password"}
        </Button>
      </form>
    </StartScreen>
  );
}
