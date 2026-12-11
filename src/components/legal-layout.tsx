import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";

export function LegalLayout({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-14">
      <p className="text-sm">
        <Link to="/" className="text-primary hover:underline">
          ← Back to NextOnList
        </Link>
      </p>
      <h1 className="mt-6 font-display text-3xl font-extrabold sm:text-4xl">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: {updated}</p>
      <div
        className={
          "[&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-bold " +
          "[&_p]:mt-3 [&_p]:leading-relaxed [&_p]:text-muted-foreground " +
          "[&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mt-1.5 [&_li]:text-muted-foreground " +
          "[&_a]:text-primary [&_a]:underline [&_strong]:text-foreground"
        }
      >
        {children}
      </div>
    </main>
  );
}
