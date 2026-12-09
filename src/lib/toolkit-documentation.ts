export type ToolkitCommand = {
  syntax: string;
  example: string;
  prerequisites: string;
  sideEffects: string;
  category: string;
};

export type ToolkitCommandGroup = { name: string; commands: ToolkitCommand[] };

const commandGroups = [
  { name: "Sessions and connections", pattern: /(?:Sessions|Context|Session|Connect-Lacc(?:DC|Worker|Exchange))/i },
  { name: "Worker operations", pattern: /LaccWorker/i },
  { name: "Active Directory", pattern: /LaccAd/i },
  { name: "Exchange", pattern: /LaccExchange|LaccMailbox/i },
  { name: "Development and deployment", pattern: /Lacc(?:Verify|Project|Ci|Deploy|Environment|Checkpoint)/i },
  { name: "Diagnostics and ID Flow", pattern: /Lacc(?:Software|Remote|FilePermission|IdFlow)/i },
];

export function parseToolkitCommandGroups(markdown: string): ToolkitCommandGroup[] {
  const reference = markdown.split(/^## Command reference\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  const lines = reference.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => /^\|\s*Command and syntax\s*\|/.test(line));
  if (headerIndex < 0) return [];

  const headers = splitTableRow(lines[headerIndex]).map((value) => value.toLowerCase());
  const groups = new Map<string, ToolkitCommand[]>();
  for (const line of lines.slice(headerIndex + 2)) {
    if (!line.trim().startsWith("|")) break;
    const cells = splitTableRow(line);
    if (cells.length !== headers.length) continue;
    const syntax = cells[0];
    const commandName = syntax.match(/`?([A-Z][A-Za-z0-9-]+)/)?.[1] ?? syntax;
    const category = commandGroups.find((group) => group.pattern.test(commandName))?.name ?? "Other commands";
    const command = {
      syntax,
      example: cells[headers.indexOf("example")] ?? "",
      prerequisites: cells.find((_, index) => headers[index].startsWith("prerequisites")) ?? "",
      sideEffects: cells.find((_, index) => headers[index].startsWith("side effects")) ?? "",
      category,
    };
    const group = groups.get(category) ?? [];
    group.push(command);
    groups.set(category, group);
  }

  return commandGroups
    .map(({ name }) => ({ name, commands: groups.get(name) ?? [] }))
    .concat(groups.has("Other commands") ? [{ name: "Other commands", commands: groups.get("Other commands")! }] : [])
    .filter((group) => group.commands.length > 0);
}

function splitTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}
