import { describe, expect, it } from "vitest";
import { parseToolkitCommandGroups } from "@/lib/toolkit-documentation";

const documentation = `# Toolkit

## Command reference

All commands are documented here.

| Command and syntax | Example | Prerequisites and permission | Side effects |
| --- | --- | --- | --- |
| \`Get-LaccSessions\` | \`Get-LaccSessions\` | PowerShell 5.1+; toolkit user | Lists this shell's sessions. |
| \`Connect-LaccDC -ComputerName <host>\` | \`Connect-LaccDC -ComputerName 'dc.example.invalid'\` | Approved Windows host; delegated remoting rights | Opens a session after a secure prompt. |
| \`Get-LaccAdDomain\` | \`Get-LaccAdDomain\` | Directory read rights | Reads domain metadata. |
| \`Find-LaccMailbox -Identity <identity>\` | \`Find-LaccMailbox -Identity 'synthetic.user'\` | Exchange session and read RBAC | Reads mailbox metadata. |
| \`Invoke-LaccVerifyPortal -RepositoryRoot <path>\` | \`Invoke-LaccVerifyPortal -RepositoryRoot '/work/portal'\` | pnpm and repository dependencies | Writes normal local build outputs. |
| \`Get-LaccSoftwareInfo [-Name <tool[]>]\` | \`Get-LaccSoftwareInfo -Name PowerShell,git\` | Supported workstation | Reads local versions and paths. |

## Safety

This section is not part of the command table.
`;

describe("toolkit command documentation", () => {
  it("groups all reference fields without changing their Markdown values", () => {
    const groups = parseToolkitCommandGroups(documentation);

    expect(groups.map(({ name }) => name)).toEqual([
      "Sessions and connections",
      "Active Directory",
      "Exchange",
      "Development and deployment",
      "Diagnostics and ID Flow",
    ]);
    expect(groups.reduce((count, group) => count + group.commands.length, 0)).toBe(6);
    expect(groups[0].commands[1]).toMatchObject({
      syntax: "`Connect-LaccDC -ComputerName <host>`",
      example: "`Connect-LaccDC -ComputerName 'dc.example.invalid'`",
      prerequisites: "Approved Windows host; delegated remoting rights",
      sideEffects: "Opens a session after a secure prompt.",
      category: "Sessions and connections",
    });
    expect(groups.at(-1)?.commands[0].syntax).toBe("`Get-LaccSoftwareInfo [-Name <tool[]>]`");
  });

  it("returns no command groups when the release guide has no command table", () => {
    expect(parseToolkitCommandGroups("# Toolkit\n\nNo command reference is published.")).toEqual([]);
  });
});
