"use client";

import { Bot, Database, Layers3, Menu, SquareActivity, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";

const sections = [
  {
    href: "/software", label: "Agents", Icon: Bot,
    modules: [
      { href: "/software", label: "Data Engineer" },
      { href: "/slides", label: "Slide Builder" },
      { href: "/videos", label: "Videographer" },
    ],
  },
  {
    href: "/data", label: "Data", Icon: Database,
    modules: [{ href: "/data", label: "Data Lake" }],
  },
  {
    href: "/observability", label: "Observability", Icon: SquareActivity,
    modules: [
      { href: "/jobs/saved", label: "Saved Jobs" },
      { href: "/projects", label: "Projects" },
      { href: "/observability/cleaner", label: "Data Cleaner" },
      { href: "/observability/resources", label: "Resource Management" },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const matches = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const matchesModule = ({ href }: { href: string }) => matches(href === "/jobs/saved" ? "/jobs" : href);
  const active = sections.find(section => matches(section.href) || section.modules.some(matchesModule)) ?? sections[0];

  return (
    <aside className="navigation" onKeyDown={event => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        toggle.current?.focus();
      }
    }}>
      <div className="section-rail">
        <Link href="/software" className="rail-home" aria-label="Research Control home">
          <Layers3 size={26} aria-hidden="true" />
        </Link>
        <button className="rail-toggle" ref={toggle} aria-label={`${active.label} modules`}
          aria-expanded={open} aria-controls="module-sidebar" onClick={() => setOpen(!open)}>
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
        <nav aria-label="Console sections">
          {sections.map(({ href, label, Icon }) => (
            <Link key={href} href={href} aria-label={label} title={label}
              aria-current={active.href === href ? "true" : undefined} onClick={() => setOpen(false)}>
              <Icon size={21} strokeWidth={1.9} aria-hidden="true" />
            </Link>
          ))}
        </nav>
      </div>
      {open && <button className="module-backdrop" aria-label="Close modules" onClick={() => setOpen(false)} />}
      <div id="module-sidebar" className={open ? "sidebar is-open" : "sidebar"}>
        <strong>{active.label}</strong>
        <nav className="sidebar-nav" aria-label={`${active.label} modules`}>
          {active.modules.map(({ href, label }) => {
            const selected = matchesModule({ href });
            return (
              <Link key={href} href={href} className="sidebar-link" onClick={() => setOpen(false)}
                aria-current={selected ? "page" : undefined}>
                {label}
              </Link>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
