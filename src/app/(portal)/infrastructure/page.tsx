import Link from "next/link";
import { AlertTriangle, BookOpenText, ChevronRight, FileSearch, Info, ShieldAlert } from "lucide-react";
import { requireAdmin } from "@/lib/authz";
import { InfrastructureToolkit } from "@/components/infrastructure-toolkit";
import { InlineMarkdown, MarkdownContent } from "@/components/markdown-content";
import {
  getInfrastructureDocumentSet,
  searchInfrastructureSections,
  type InfrastructureBlock,
  type InfrastructureSection,
} from "@/lib/infrastructure-content";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SearchParams = Promise<{ q?: string | string[]; section?: string | string[] }>;

export default async function InfrastructurePage({ searchParams }: { searchParams: SearchParams }) {
  const employee = await requireAdmin();
  const params = await searchParams;
  const query = single(params.q).trim().slice(0, 120);
  const requestedSection = single(params.section);
  let documentSet: Awaited<ReturnType<typeof getInfrastructureDocumentSet>> = null;
  let handbookUnavailable = false;
  try {
    documentSet = await getInfrastructureDocumentSet();
  } catch (error) {
    handbookUnavailable = true;
    console.error("Infrastructure handbook lookup failed.", error);
  }
  const matches = documentSet ? searchInfrastructureSections(documentSet.sections, query) : [];
  const selected = matches.find((section) => section.id === requestedSection) ?? matches[0];
  const categories = [...new Set(matches.map((section) => section.category))];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="flex items-center gap-2 text-sm font-medium text-primary">
          <BookOpenText className="size-4" /> IT reference
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Infrastructure handbook</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          A read-only operational reference. Findings reflect the reviewed source and date shown below; this page does
          not report live system status.
        </p>
      </header>

      {!documentSet ? (
        <div className="rounded-xl border bg-card p-6" role="status">
          <div className="flex items-start gap-3">
            <FileSearch className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div>
              <h2 className="font-semibold">
                {handbookUnavailable ? "Infrastructure reference is unavailable" : "No reviewed handbook is published"}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {handbookUnavailable
                  ? "The restricted handbook content is unavailable. Toolkit access remains available below."
                  : "The restricted content store has no published document version."}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid min-w-0 gap-4 md:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)]">
          <div className="md:hidden">
            <details className="rounded-xl border bg-card">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 font-medium">
                <span>Browse sections{query ? ` · ${matches.length} results` : ""}</span>
                <ChevronRight className="size-4 rotate-90 transition-transform open:-rotate-90" />
              </summary>
              <div className="border-t p-3">
                <SectionNavigation
                  sections={matches}
                  categories={categories}
                  query={query}
                  selectedId={selected?.id}
                  mobile
                />
              </div>
            </details>
          </div>

          <aside className="hidden min-w-0 md:block">
            <div className="sticky top-20 max-h-[calc(100vh-6rem)] space-y-4 overflow-y-auto rounded-xl border bg-card p-3">
              <SectionNavigation sections={matches} categories={categories} query={query} selectedId={selected?.id} />
            </div>
          </aside>

          <main className="min-w-0 space-y-4">
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">Restricted reference</p>
                  <p className="mt-1 text-sm font-medium">
                    Version {documentSet.version}
                    {documentSet.source === "Synthetic Preview documentation" && (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                        Synthetic Preview
                      </span>
                    )}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">Reviewed {formatDate(documentSet.reviewedAt)}</p>
              </div>
              <p className="mt-2 break-words text-xs text-muted-foreground">
                Source: {documentSet.source} · Maintained by {documentSet.author}
              </p>
            </div>

            {!matches.length ? (
              <div className="rounded-xl border bg-card p-8 text-center" role="status">
                <FileSearch className="mx-auto size-7 text-muted-foreground" />
                <h2 className="mt-3 font-semibold">No sections match “{query}”</h2>
                <p className="mt-1 text-sm text-muted-foreground">Try a host, service, or topic from the handbook.</p>
                <Link
                  className="mt-4 inline-flex rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
                  href="/infrastructure"
                  prefetch={false}
                >
                  Clear search
                </Link>
              </div>
            ) : selected ? (
              <article className="min-w-0 rounded-xl border bg-card p-4 sm:p-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded-full bg-muted px-2.5 py-1 font-medium text-foreground">
                    {selected.category}
                  </span>
                  <EvidenceLabel label={selected.evidenceLabel} />
                </div>
                <h2 className="mt-4 text-2xl font-semibold tracking-tight">{selected.title}</h2>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>Source IDs: {selected.sourceIds.length ? selected.sourceIds.join(", ") : "Not listed"}</span>
                  {selected.observedAt && <span>Observed {formatTimestamp(selected.observedAt)}</span>}
                  <a className="underline underline-offset-2" href="#section-content">
                    Link to this section
                  </a>
                </div>
                <div id="section-content" className="mt-6 space-y-5">
                  <SectionBlocks blocks={selected.blocks} sections={documentSet.sections} />
                </div>
                <div className="mt-8 border-t pt-4 text-xs text-muted-foreground">
                  <p>
                    Version {documentSet.version} · {documentSet.author} · reviewed {formatDate(documentSet.reviewedAt)}
                  </p>
                  <p className="mt-1">Static findings are historical until confirmed through an authorized review.</p>
                </div>
              </article>
            ) : null}
          </main>
        </div>
      )}
      {employee.role === "SUPER_ADMIN" && <InfrastructureToolkit />}
    </div>
  );
}

function SectionNavigation({
  sections,
  categories,
  query,
  selectedId,
  mobile = false,
}: {
  sections: InfrastructureSection[];
  categories: string[];
  query: string;
  selectedId?: string;
  mobile?: boolean;
}) {
  return (
    <>
      <form action="/infrastructure" method="get" role="search" className="space-y-2">
        <label
          htmlFor={mobile ? "infrastructure-search-mobile" : "infrastructure-search"}
          className="text-sm font-semibold"
        >
          Search handbook
        </label>
        <div className="flex min-w-0 gap-2">
          <input
            id={mobile ? "infrastructure-search-mobile" : "infrastructure-search"}
            aria-label="Search infrastructure documentation"
            name="q"
            defaultValue={query}
            maxLength={120}
            placeholder="Search hosts and topics"
            className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button className="h-10 shrink-0 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Search
          </button>
        </div>
      </form>
      <nav aria-label={mobile ? "Mobile handbook sections" : "Handbook sections"} className="space-y-4">
        {!sections.length && <p className="px-2 py-3 text-sm text-muted-foreground">No matching sections.</p>}
        {categories.map((category) => (
          <section key={category}>
            <h2 className="px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{category}</h2>
            <ul className="mt-1 space-y-1">
              {sections
                .filter((section) => section.category === category)
                .map((section) => (
                  <li key={section.id}>
                    <Link
                      prefetch={false}
                      href={sectionHref(section.id, query)}
                      aria-current={section.id === selectedId ? "page" : undefined}
                      className={`block rounded-lg px-2.5 py-2 text-sm leading-5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${section.id === selectedId ? "bg-primary/10 font-medium text-primary" : "text-foreground"}`}
                    >
                      {section.title}
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </nav>
    </>
  );
}

function SectionBlocks({ blocks, sections }: { blocks: InfrastructureBlock[]; sections: InfrastructureSection[] }) {
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === "paragraph")
          return (
            <MarkdownContent
              key={index}
              markdown={block.text}
              className="max-w-4xl text-sm leading-7 text-foreground/90"
            />
          );
        if (block.type === "heading")
          return block.level === 2 ? (
            <h3 key={index} className="pt-2 text-lg font-semibold">
              <InlineMarkdown text={block.text} />
            </h3>
          ) : (
            <h4 key={index} className="pt-1 font-semibold">
              <InlineMarkdown text={block.text} />
            </h4>
          );
        if (block.type === "callout")
          return (
            <aside
              key={index}
              className={`rounded-lg border p-4 ${block.tone === "security" ? "border-red-200 bg-red-50 text-red-950" : block.tone === "review" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-blue-200 bg-blue-50 text-blue-950"}`}
            >
              <div className="flex items-start gap-3">
                {block.tone === "security" ? (
                  <ShieldAlert className="mt-0.5 size-5 shrink-0" />
                ) : block.tone === "review" ? (
                  <AlertTriangle className="mt-0.5 size-5 shrink-0" />
                ) : (
                  <Info className="mt-0.5 size-5 shrink-0" />
                )}
                <div>
                  <h3 className="font-semibold">
                    <InlineMarkdown text={block.label} />
                  </h3>
                  <MarkdownContent markdown={block.text} className="mt-1 text-sm leading-6" />
                </div>
              </div>
            </aside>
          );
        if (block.type === "table")
          return (
            <figure key={index} className="min-w-0">
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-max border-collapse text-left text-sm">
                  <caption className="sr-only">{block.caption ?? "Infrastructure reference table"}</caption>
                  <thead className="bg-muted/70">
                    <tr>
                      {block.headers.map((header, cellIndex) => (
                        <th key={cellIndex} scope="col" className="whitespace-nowrap px-3 py-2.5 font-semibold">
                          <InlineMarkdown text={header} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={row.id ?? rowIndex} id={row.id} className="border-t align-top">
                        {block.headers.map((_, cellIndex) => (
                          <td key={cellIndex} className="max-w-[32rem] px-3 py-2.5 leading-6">
                            <InlineMarkdown text={row.cells[cellIndex] ?? "—"} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {block.caption && <figcaption className="mt-2 text-xs text-muted-foreground">{block.caption}</figcaption>}
            </figure>
          );
        if (block.type === "diagram")
          return (
            <figure key={index} className="rounded-xl border bg-muted/30 p-4">
              <figcaption className="font-semibold">Architecture diagram</figcaption>
              <ol
                className={`mt-3 grid gap-3 ${block.direction === "horizontal" ? "sm:grid-cols-2 xl:grid-cols-3" : "grid-cols-1"}`}
              >
                {block.nodes.map((node) => (
                  <li key={node.id} className="min-w-0 rounded-lg border bg-background p-3">
                    <p className="break-words text-sm font-medium">
                      {node.hostAnchor ? (
                        <a className="text-primary underline underline-offset-2" href={`#${node.hostAnchor}`}>
                          <InlineMarkdown text={node.label} />
                        </a>
                      ) : (
                        <InlineMarkdown text={node.label} />
                      )}
                    </p>
                    <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                      {block.edges
                        .filter((edge) => edge.from === node.id)
                        .map((edge) => (
                          <li key={`${edge.from}-${edge.to}`}>
                            <span aria-hidden="true">↓ </span>
                            {edge.label ? (
                              <>
                                <InlineMarkdown text={edge.label} />:{" "}
                              </>
                            ) : (
                              ""
                            )}
                            <InlineMarkdown text={block.nodes.find((item) => item.id === edge.to)?.label ?? edge.to} />
                          </li>
                        ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </figure>
          );
        if (block.type === "references")
          return (
            <nav key={index} aria-label="Related handbook sections" className="rounded-lg border p-4">
              <h3 className="font-semibold">Related sections</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {block.links
                  .filter((link) => sections.some((section) => section.id === link.sectionId))
                  .map((link) => (
                    <li key={`${link.sectionId}-${link.anchor ?? ""}`}>
                      <Link
                        prefetch={false}
                        className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm text-primary hover:bg-muted"
                        href={`${sectionHref(link.sectionId, "")}${link.anchor ? `#${link.anchor}` : ""}`}
                      >
                        <InlineMarkdown text={link.label} />
                        <ChevronRight className="size-3.5" />
                      </Link>
                    </li>
                  ))}
              </ul>
            </nav>
          );
        return null;
      })}
    </>
  );
}

function EvidenceLabel({ label }: { label: InfrastructureSection["evidenceLabel"] }) {
  const style =
    label === "Observed"
      ? "bg-emerald-100 text-emerald-900"
      : label === "Reported"
        ? "bg-blue-100 text-blue-900"
        : label === "Inferred"
          ? "bg-violet-100 text-violet-900"
          : label === "Unknown"
            ? "bg-amber-100 text-amber-950"
            : "bg-slate-100 text-slate-900";
  return <span className={`rounded-full px-2.5 py-1 font-medium ${style}`}>{label}</span>;
}

function sectionHref(sectionId: string, query: string) {
  const params = new URLSearchParams({ section: sectionId });
  if (query) params.set("q", query);
  return `/infrastructure?${params.toString()}`;
}

function single(value: string | string[] | undefined) {
  return typeof value === "string" ? value : (value?.[0] ?? "");
}

function formatDate(value: Date | string) {
  const date = value instanceof Date ? value : new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? "Not recorded"
    : new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function formatTimestamp(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
    timeZoneName: "short",
  }).format(value);
}
