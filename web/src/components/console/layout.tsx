import type { ReactNode } from "react";

export function PageHeader({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-3xl font-semibold tracking-tight wrap-anywhere">{title}</h1>
        {sub && <div className="mt-1 text-sm text-muted-foreground">{sub}</div>}
      </div>
      {action}
    </header>
  );
}

/** Content with a narrow column next to it, or below it when there's no room. */
export function WithAside({ aside, children }: { aside: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-12 gap-y-10 @[50rem]:grid-cols-[minmax(0,1fr)_18.75rem]">
      <div className="@container flex flex-col gap-8">{children}</div>
      <aside className="@container flex flex-col gap-8">{aside}</aside>
    </div>
  );
}
