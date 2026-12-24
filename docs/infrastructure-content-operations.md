# Infrastructure content operations

The Infrastructure reader loads its active document set from the portal's private PostgreSQL database. It does not read a handbook from the public repository, a static asset, or a browser-accessible object URL. The route requires an active Admin or Super Admin session before querying the document tables. Page responses use `private, no-store`, carry `noindex`, and render structured JSON blocks as React text and components; raw HTML and executable Markdown are not supported.

## Preview

`tests/fixtures/infrastructure-preview.json` contains synthetic examples only. In an explicitly configured Vercel Preview environment, apply the document migration and seed the preview database with:

```sh
VERCEL_ENV=preview INFRASTRUCTURE_SEED_SYNTHETIC=true node scripts/seed-infrastructure-preview.mjs
```

The seeder accepts only the approved Preview Neon hosts and refuses to replace a published non-synthetic set. It does not import source handbooks or raw discovery reports. Do not run the seeder against Production.

## Reviewed updates

Content updates are a separate reviewed operation. Prepare structured sections from the private source in a restricted local workspace, without adding the handbook, generated JSON, exports, screenshots, or source links to this repository. Keep the same section IDs where topics remain stable. Preserve each evidence label, source ID, observed date, reviewed date, and uncertainty from the source. The renderer supports paragraphs, headings, callouts, tables, diagrams, and internal references. The authenticated Toolkit section serves the separate versioned command reference.

An authorized reviewer checks the rendered synthetic equivalent and the proposed private document set before import. The schema supports a new `STAGED` document set with version, author, source description, review date, and ordered sections. No reviewed importer is implemented in either repository, so do not write document data with ad hoc SQL or claim this procedure is executable yet. Implement and review a parameterized importer before any staging write. After review, publish within one database transaction by retiring the current set and publishing the staged version with the reviewer identity and publication time. The schema makes section versions immutable and permits only `STAGED → PUBLISHED → RETIRED` transitions. Keep the previous version for audit and rollback review; rollback is a newly reviewed version, not an edit to old content.

Restrict database access to approved server-side principals. Never place database credentials in client code or logs. Keep raw discovery evidence in its separately approved restricted storage. Test the new version with synthetic content first, then verify Admin and Super Admin access and confirm Technician and employee requests receive no document content before publishing the reviewed set.
