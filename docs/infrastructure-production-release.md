# Infrastructure production release and import

This procedure applies an approved handbook version from its private source to the restricted PostgreSQL content store. The handbook, converted section data, screenshots, credentials, and discovery evidence must stay out of this public repository, its Git history, public assets, browser bundles, support tickets, build logs, and chat.

No Production migration or real content import has been performed. Start only after separate approval for the Production release and the real handbook import.

## Release gates

Before making a Production change:

1. Record the approved private source commit and the reviewer who confirmed it is the intended handbook version. Keep that record in the approved private change system.
2. Approve the portal commit and Production change window. Confirm the target Production project and branch against the approved release record. Do not identify a target from a copied connection string alone.
3. Confirm an approved database backup or restorable Neon point-in-time snapshot exists. Record the restore point in the private change record.
4. Confirm the Production schema does not already contain these tables or indexes. If any object from migration `0004_infrastructure_documents.sql` exists, stop and reconcile the schema before applying it.
5. Confirm the operator is using an approved server-side database principal through the organization's secret manager. Do not paste connection strings into a terminal transcript, shell history, issue, or browser.

## Apply the schema

Apply [`db/migrations/0004_infrastructure_documents.sql`](../db/migrations/0004_infrastructure_documents.sql) to the verified Production database using the approved migration runner. The migration is additive and wraps its DDL in a transaction. It creates the version and section tables, enforces one published set, and prevents mutation of published sections. Do not edit the migration after it has been applied; use a new numbered migration for later schema changes.

Verify the migration completed and the expected table, trigger, and index names exist. Keep result output to schema object names and success/failure status. Do not query or log document content during schema verification.

If the migration fails, allow its transaction to roll back, preserve the error in the restricted change record without credentials or content, and do not deploy the portal code. Do not remove partially created objects manually until the database state has been reviewed.

## Deploy the approved portal commit

After the schema migration succeeds, merge the approved portal commit through the repository's normal review process and let the connected Vercel project create its Production deployment. Confirm the deployment's Git commit SHA matches the approved release record before continuing. Do not promote an unrelated Preview deployment or deploy a commit whose source diff has not passed the public-repository content scan. The new route can safely show its empty state until the reviewed document set is published.

## Prepare and import the real handbook

Perform conversion and import from an approved restricted workstation or private automation environment. Do not use the public portal checkout as a staging directory.

1. Fetch the approved private source commit directly from the private automation repository. Do not export either handbook file into this repository, a public CI artifact, or a public build workspace.
2. Convert the handbook topics into the portal's structured section format in an encrypted temporary workspace with access limited to the importer and reviewer. Preserve source evidence labels, source identifiers, observed timestamps, uncertainty, cross-references, and review dates. Render tables, diagrams, and references as supported structured blocks. Reject raw HTML, scripts, unsupported Markdown, and links that expose private files.
3. Validate the package against the portal's content schema and check that it contains the expected section count, unique section IDs, and valid references. Keep the expected count in the restricted change record. Review the rendered result in a restricted environment. Keep review screenshots out of the public repository and ordinary CI/build logs.
4. Open a second-person review record containing the private source commit, package hash, section count, reviewer, author, and review date. Keep the record and hash in the approved private system.
5. Stop before database writes unless a reviewed parameterized importer has been implemented and separately approved. No handbook importer currently exists in either repository; this runbook does not authorize ad hoc SQL or an import. Once the importer gate is satisfied, it may insert a new `STAGED` document set and all sections. It must not write handbook text to standard output, application logs, query logs, or deployment logs. The browser reader only selects `PUBLISHED` sets, so the staged version is not available through the portal.
6. In the restricted database session, verify only the staged version number, status, review date, and section count. Have the reviewer compare the rendered/private review copy with the source. If the staged package is wrong, leave it unpublished and create a new higher-numbered version; the schema intentionally does not permit deleting versions.
7. After reviewer sign-off, publish in one transaction: retire the existing published set if one exists, then set the approved staged set to `PUBLISHED` with the reviewer identity and publication time. The partial unique index permits only one published set. Record the published version and transaction result in the private change record.
8. Remove the temporary plaintext package and conversion workspace according to the approved retention policy. Retain only the private source, the approved private review record, and the restricted database version.

The import operation must not use the Preview seeder. That script is deliberately Preview-only and accepts synthetic content only. No private handbook content may be placed in Preview.

## Production verification

After the approved code deployment and import, verify through authenticated browser sessions:

- Admin and Super Admin can open all approved sections, follow internal references, search, and view inventory tables and diagrams.
- Technician and ordinary staff sessions cannot see the Infrastructure navigation entry or retrieve section content through direct routes, query parameters, search, or any content endpoint.
- Restricted responses use `private, no-store`, remain unindexed, and contain no unexpected caching headers.
- Public assets, source maps, client chunks, deployment files, build output, browser console, and application logs do not contain handbook text, real host identifiers, addresses, findings, or recovery instructions.
- Existing ticket, inventory, agreement, and automation smoke checks still pass.

Do not save screenshots containing real handbook content to the public repository or attach them to public review records. If visual evidence is required, store it only in the approved restricted system. Synthetic Preview screenshots may be used in public engineering review.

## Recovery

The migration is additive. If the portal code fails, redeploy the last known good application version and leave the schema in place. Do not attempt to drop the document tables during an application rollback.

If the imported content is wrong, remove it from service by publishing a separately reviewed replacement version. Do not update or delete published sections. If a prior version must be restored, prepare and review it as a new version, then publish it through the same transaction sequence. Preserve the prior versions and audit record.

## Approval boundary

The plan and migration file do not authorize a Production change. Do not run the migration, connect the importer to Production, stage real content, publish real content, or deploy the portal to Production until the owner explicitly approves those actions.
