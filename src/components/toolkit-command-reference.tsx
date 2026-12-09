"use client";

import { useMemo, useState } from "react";
import { MarkdownCodeBlock, MarkdownContent } from "@/components/markdown-content";
import { parseToolkitCommandGroups, type ToolkitCommand } from "@/lib/toolkit-documentation";

export function ToolkitCommandReference({ markdown, introduction = "" }: { markdown: string; introduction?: string }) {
  const groups = useMemo(() => parseToolkitCommandGroups(markdown), [markdown]);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = groups
    .map((group) => ({
      ...group,
      commands: group.commands.filter((command) =>
        [command.syntax, command.example, command.prerequisites, command.sideEffects, group.name]
          .join(" ")
          .toLocaleLowerCase()
          .includes(normalizedQuery),
      ),
    }))
    .filter((group) => group.commands.length > 0);
  const commandCount = groups.reduce((count, group) => count + group.commands.length, 0);

  return (
    <section aria-labelledby="toolkit-commands-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="toolkit-commands-title" className="text-xl font-semibold tracking-tight">
            Command reference
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {normalizedQuery
              ? `${filtered.reduce((count, group) => count + group.commands.length, 0)} of ${commandCount} commands`
              : `${commandCount} commands`}
          </p>
        </div>
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium sm:max-w-sm" htmlFor="toolkit-command-search">
          Search commands
          <input
            id="toolkit-command-search"
            aria-label={`Search ${commandCount} commands`}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Name, syntax, permission, or effect"
            className="h-10 min-w-0 rounded-md border bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
      </div>
      {introduction && <MarkdownContent markdown={introduction} className="max-w-4xl text-muted-foreground" />}
      {!filtered.length ? (
        <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
          No commands match “{query}”.
        </p>
      ) : (
        <div className="space-y-3">
          {filtered.map((group) => (
            <details key={group.name} open className="rounded-lg border">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span role="heading" aria-level={4}>
                  {group.name}
                </span>
                <span className="text-xs font-normal text-muted-foreground">{group.commands.length}</span>
              </summary>
              <div className="space-y-2 border-t p-3 sm:p-4">
                {group.commands.map((command) => (
                  <CommandDetails key={command.syntax} command={command} />
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function CommandDetails({ command }: { command: ToolkitCommand }) {
  const name = command.syntax.match(/`?([A-Z][A-Za-z0-9-]+)/)?.[1] ?? "Command details";
  const syntax = command.syntax.replace(/^`|`$/g, "");
  return (
    <details className="min-w-0 rounded-md border bg-background">
      <summary className="flex min-h-11 cursor-pointer items-center px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <code className="min-w-0 break-words font-mono text-sm font-semibold [overflow-wrap:anywhere]">{syntax}</code>
      </summary>
      <div className="grid min-w-0 gap-4 border-t p-3 sm:p-4 lg:grid-cols-2">
        <section className="min-w-0 space-y-2">
          <h4 className="text-sm font-semibold">Syntax</h4>
          <MarkdownCodeBlock text={syntax} language="powershell" label={`Copy ${name} syntax`} />
        </section>
        <CommandField label="Example" content={command.example} />
        <CommandField label="Prerequisites and permissions" content={command.prerequisites} />
        <CommandField label="Potential side effects" content={command.sideEffects} />
      </div>
    </details>
  );
}

function CommandField({ label, content }: { label: string; content: string }) {
  return (
    <section className="min-w-0 space-y-1">
      <h4 className="text-sm font-semibold">{label}</h4>
      <div className="text-sm leading-6 text-muted-foreground">
        <MarkdownContent markdown={content} />
      </div>
    </section>
  );
}

export function splitToolkitDocumentation(markdown: string) {
  const heading = /^## Command reference\s*$/m.exec(markdown);
  if (!heading) return { before: markdown, reference: "", after: "" };
  const start = heading.index + heading[0].length;
  const tail = markdown.slice(start);
  const tableStart = tail.search(/^\|\s*Command and syntax\s*\|/m);
  if (tableStart < 0) return { before: markdown.slice(0, start), reference: tail, after: "" };
  const tableEndMatch = /^## /m.exec(tail.slice(tableStart));
  const tableEnd = tableEndMatch ? tableStart + tableEndMatch.index : tail.length;
  const before = markdown.slice(0, heading.index);
  const introduction = tail.slice(0, tableStart);
  const reference = markdown;
  const after = tail.slice(tableEnd);
  return { before, introduction, reference, after };
}
