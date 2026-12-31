import { Server } from "lucide-react";
import { cn } from "@/lib/utils";

/** The name of the app, as the heading of screens without a page. */
export const Brand = ({ className }: { className?: string }) => (
  <h1 className={cn("flex items-center gap-2.5 font-semibold", className)}>
    <Server aria-hidden className="size-5 shrink-0" />
    Atlas
  </h1>
);
