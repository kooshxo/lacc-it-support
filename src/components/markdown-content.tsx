"use client";

import { useState, type ElementType } from "react";
import styles from "./markdown-content.module.css";

type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "quote"; text: string }
  | { type: "code"; language: string; text: string }
  | { type: "table"; headers: string[]; rows: string[][] };

export function MarkdownContent({ markdown, className = "" }: { markdown: string; className?: string }) {
  const blocks = parseBlocks(markdown);
  return (
    <div className={`space-y-4 break-words text-sm leading-6 ${className}`}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const Tag = `h${Math.min(block.level + 2, 6)}` as ElementType;
          return (
            <Tag key={index} className="font-semibold tracking-tight text-foreground">
              <InlineMarkdown text={block.text} />
            </Tag>
          );
        }
        if (block.type === "paragraph")
          return (
            <p key={index}>
              <InlineMarkdown text={block.text} />
            </p>
          );
        if (block.type === "quote")
          return (
            <blockquote key={index} className="border-l-2 pl-4 text-muted-foreground">
              <InlineMarkdown text={block.text} />
            </blockquote>
          );
        if (block.type === "list") {
          const Tag = block.ordered ? "ol" : "ul";
          return (
            <Tag key={index} className={`${block.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-6`}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <InlineMarkdown text={item} />
                </li>
              ))}
            </Tag>
          );
        }
        if (block.type === "table")
          return (
            <div key={index} className="max-w-full overflow-x-auto rounded-lg border">
              <table className="w-full min-w-max border-collapse text-left text-sm">
                <thead className="bg-muted/70">
                  <tr>
                    {block.headers.map((cell, cellIndex) => (
                      <th key={cellIndex} scope="col" className="max-w-80 whitespace-normal px-3 py-2 font-semibold">
                        <InlineMarkdown text={cell} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-t align-top">
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex} className="max-w-96 whitespace-normal break-words px-3 py-2">
                          <InlineMarkdown text={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        return <MarkdownCodeBlock key={index} text={block.text} language={block.language} />;
      })}
    </div>
  );
}

export function MarkdownCodeBlock({
  text,
  language,
  label = "PowerShell command",
}: {
  text: string;
  language: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const isPowerShell = /^(powershell|pwsh|ps1)$/i.test(language);
  return (
    <div
      className={`${styles.codeBlock} min-w-0 max-w-full overflow-hidden rounded-lg border bg-slate-950 text-slate-100`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-3 py-2 text-xs text-slate-300">
        <span>{isPowerShell ? "PowerShell" : language || "Code"}</span>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          className="rounded px-2 py-1 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setCopyFailed(false);
              window.setTimeout(() => setCopied(false), 1500);
            } catch {
              setCopyFailed(true);
            }
          }}
        >
          {copied ? "Copied" : copyFailed ? "Copy unavailable" : "Copy"}
        </button>
      </div>
      <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words p-4 text-xs leading-5">
        <code>{isPowerShell ? <PowerShellHighlight text={text} /> : text}</code>
      </pre>
    </div>
  );
}

export function InlineMarkdown({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
        if (part.startsWith("*") && part.endsWith("*")) return <em key={index}>{part.slice(1, -1)}</em>;
        if (part.startsWith("`") && part.endsWith("`"))
          return (
            <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
              {part.slice(1, -1)}
            </code>
          );
        const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (link) {
          const href = link[2];
          if (/^(https?:|mailto:|\/|#)/i.test(href))
            return (
              <a key={index} href={href} className="text-primary underline underline-offset-2">
                {link[1]}
              </a>
            );
        }
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}

function PowerShellHighlight({ text }: { text: string }) {
  const tokenPattern =
    /(#.*$|'(?:[^']|'')*'|"(?:[^"]|`.)*"|\$[A-Za-z_][\w:]*|-[A-Za-z][\w-]*|\b(?:function|param|if|else|elseif|throw|return|foreach|in|try|catch|finally)\b|\b[A-Z][A-Za-z]+-[A-Za-z][\w-]*\b)/gm;
  const tokens = [...text.matchAll(tokenPattern)];
  let last = 0;
  const parts = [];
  for (const [index, token] of tokens.entries()) {
    const value = token[0];
    const start = token.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    const className = value.startsWith("#")
      ? "hljs-comment"
      : value.startsWith("'") || value.startsWith('"')
        ? "hljs-string"
        : value.startsWith("$")
          ? "hljs-variable"
          : value.startsWith("-")
            ? "hljs-attribute"
            : /^(function|param|if|else|elseif|throw|return|foreach|in|try|catch|finally)$/.test(value)
              ? "hljs-keyword"
              : "hljs-built_in";
    parts.push(
      <span key={`${start}-${index}`} className={className}>
        {value}
      </span>,
    );
    last = start + value.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: Block[] = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      index++;
      continue;
    }
    if (line.startsWith("```")) {
      const language = line.slice(3).trim();
      const codeLines: string[] = [];
      index++;
      while (index < lines.length && !lines[index].startsWith("```")) codeLines.push(lines[index++]);
      index++;
      blocks.push({ type: "code", language, text: codeLines.join("\n") });
      continue;
    }
    if (line.trim().startsWith("|") && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const headers = splitMarkdownTableLine(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim().startsWith("|"))
        rows.push(splitMarkdownTableLine(lines[index++]));
      blocks.push({ type: "table", headers, rows });
      continue;
    }
    const listMatch = line.match(/^\s*((?:[-*+])|(?:\d+[.)]))\s+(.+)$/);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]);
      const items: string[] = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s*((?:[-*+])|(?:\d+[.)]))\s+(.+)$/);
        if (!item || ordered !== /^\d/.test(item[1])) break;
        items.push(item[2]);
        index++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].startsWith(">")) quote.push(lines[index++].replace(/^>\s?/, ""));
      blocks.push({ type: "quote", text: quote.join(" ") });
      continue;
    }
    const paragraph = [line];
    index++;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,6}\s|```|\s*\||\s*[-*+]\s|\s*\d+[.)]\s|>)/.test(lines[index])
    ) {
      paragraph.push(lines[index++]);
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}

function isTableDivider(line: string) {
  const cells = splitMarkdownTableLine(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function splitMarkdownTableLine(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}
