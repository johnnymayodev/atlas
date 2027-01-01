import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy";

/** A command or lines for a file, to run or paste somewhere else. Atlas only shows them. Long ones wrap, so all of it can be read. */
export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  const copy = async () => {
    setState((await copyText(text)) ? "copied" : "failed");
    setTimeout(() => setState(null), 2000);
  };
  return (
    <div className="mt-2 flex items-start gap-2">
      <pre tabIndex={0} aria-label={label} className="min-w-0 flex-1 rounded-md border bg-background p-3 font-mono text-xs/5 break-all whitespace-pre-wrap select-all focus-visible:-outline-offset-2">
        {text}
      </pre>
      <Button variant="secondary" aria-label={`Copy: ${label}`} onClick={copy}>
        {state === "copied" ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
        <span role="status">{state === "copied" ? "Copied" : state === "failed" ? "Select it instead" : "Copy"}</span>
      </Button>
    </div>
  );
}
