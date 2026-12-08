"use client";
import Link from "next/link";
import {
  BookOpenText,
  ClipboardList,
  LayoutDashboard,
  Menu,
  PackageOpen,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

export function MobileNav({
  elevated,
  admin,
  automation = false,
}: {
  elevated: boolean;
  admin: boolean;
  automation?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const links: Array<{ label: string; href: string; Icon: LucideIcon }> = elevated
    ? [
        { label: "Support inbox", href: "/it", Icon: ShieldCheck },
        { label: "All tickets", href: "/it?state=ALL&page=1", Icon: ClipboardList },
        { label: "Users", href: "/users", Icon: Users },
        { label: "Asset Tracker", href: "/inventory", Icon: PackageOpen },
        { label: "Equipment agreements", href: "/inventory/agreements", Icon: ClipboardList },
        { label: "New Hire Setup / Nuevas contrataciones", href: "/it/onboarding", Icon: Users },
        { label: "Printer directory / Impresoras", href: "/it/printers", Icon: Settings },
        ...(automation ? [{ label: "Provisioning & approvals", href: "/automation", Icon: ShieldCheck }] : []),
        ...(admin
          ? [
              { label: "Infrastructure", href: "/infrastructure", Icon: BookOpenText },
              { label: "System health", href: "/admin", Icon: Settings },
            ]
          : []),
      ]
    : [
        { label: "Home", href: "/dashboard", Icon: LayoutDashboard },
        { label: "Badge & access request", href: "/requests/new", Icon: Plus },
        { label: "New Hire Setup / Preparación de nuevo empleado", href: "/requests/onboarding/new", Icon: Users },
        { label: "My requests", href: "/requests", Icon: ClipboardList },
      ];
  return (
    <div className="relative md:hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={open ? "Close navigation" : "Open navigation"}
        className="relative z-[60] grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        {open ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close navigation overlay"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-30 bg-black/30"
          />
          <nav
            className="absolute right-0 top-[calc(100%+0.75rem)] z-50 max-h-[calc(100dvh-6rem)] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border bg-background p-2 text-foreground shadow-xl"
            aria-label="Mobile navigation"
          >
            {links.map(({ label, href, Icon }) => (
              <Link
                key={label}
                href={href}
                prefetch={false}
                target={href.startsWith("http") ? "_blank" : undefined}
                rel={href.startsWith("http") ? "noreferrer" : undefined}
                onClick={() => setOpen(false)}
                className="flex min-h-12 min-w-0 items-center gap-3 rounded-xl px-4 text-sm font-medium hover:bg-muted"
              >
                <Icon className="size-5 shrink-0 text-primary" />
                <span className="min-w-0 whitespace-normal break-words leading-5">{label}</span>
              </Link>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}
