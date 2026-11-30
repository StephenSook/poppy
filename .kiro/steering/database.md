---
inclusion: fileMatch
fileMatchPattern: ["core/packages/db/**", "core/services/**"]
---

# Database rules

These add to tech.md, evidence.md and api-contract.md. They do not repeat them.

## Engine and access
- One primary database: Amazon Aurora DSQL.
- The schema is plain PostgreSQL and runs unchanged on Neon, the named fallback.
- Access goes through Drizzle with the DSQL adapter.
- Pin these exactly, with no range: drizzle-orm 0.45.4, drizzle-kit 0.31.11, @aws/aurora-dsql-drizzle 0.2.0, pg 8.23.1.
- Connections use short-lived IAM tokens. No database password is stored anywhere.
- @aws/dsql-lint is a dev-only tool.

## DSQL limits
Source: docs.aws.amazon.com/aurora-dsql/latest/userguide/working-with-postgresql-compatibility-migration-guide.html, read 2026-11-24.
- DDL and DML never share a transaction.
- One DDL statement per transaction, so one statement per migration step.
- A write transaction changes at most 3,000 rows. INSERT, UPDATE and DELETE all count. Larger writes are split into batches.
- Isolation is fixed at Repeatable Read with optimistic concurrency.
- Every write transaction is idempotent and is retried on SQLSTATE 40001 with backoff.
- Foreign keys are supported and are used. A foreign-key conflict also surfaces as 40001.
- **Foreign keys added with ALTER TABLE must use NOT VALID.** The syntax is
  `ALTER TABLE t ADD CONSTRAINT c FOREIGN KEY (...) REFERENCES ... NOT VALID`. After that, run
  `ALTER TABLE ASYNC t VALIDATE CONSTRAINT c`, which returns a job_id. Wait for the job with
  `sys.wait_for_job(job_id)` before proceeding. Foreign keys declared inline in the CREATE TABLE
  statement do not need NOT VALID.
- Indexes are created with CREATE INDEX ASYNC.
- No triggers and no PL/pgSQL. Plain SQL functions only.
- No temporary tables. Use CTEs.
- No TRUNCATE. Use DELETE.
- Connections time out after one hour. Code reconnects with a fresh token.
- Collation is C only. The time zone is UTC.

## Keys
- Keys are application-generated random ids: UUIDs or the engine's unguessable IdSource.
- Never use sequential ids.
- Random keys spread writes across the key range, and ids reveal no order or count.

## Order
- The database never decides an engine order.
- C collation sorts by UTF-8 bytes. The engine orders by UTF-16 code units. They differ for some characters.
- Read the rows and let the engine sort them.
- No ORDER BY result is passed to the engine as if it were canonical.

## No running totals
- Ratings, tallies, counts on judged surfaces and credit balances are recomputed from append-only rows: votes and ledger entries.
- Application code never updates or deletes a row in an append-only table.
- A correction is a new row.

## Migrations
- Review every migration with dsql-lint before it is applied.
- Apply it in dev first.
- Never edit a migration after it is applied. A change is a new migration.
- Deletion protection is on for the cluster.
- Migrations contain CREATE ROLE and GRANT statements. They do not contain IAM role mappings or
  AWS ARNs. IAM mappings are applied in the deploy step, with ARNs read from deploy parameters
  at apply time, never committed to the repository.
- No migration file may contain the string "arn:aws". The build checks this before any migration
  is applied and fails if a match is found.

## Tests
- Most tests run against plain PostgreSQL in Docker, for speed.
- A small suite runs against a real DSQL cluster for the DSQL-only behaviours: the 40001 retry, the 3,000-row cap and one DDL per transaction.
- A test never connects to a production cluster.

## Privacy at rest
- Study identities, invitation codes, and account links each live in their own tables.
- Consent is recorded as `participants.consent_recorded_at`, a nullable timestamp on the `participants` row; it is not a separate table.
- Invitation codes are stored only as hashes.
- These tables are never joined into a public export query.
- The public export is built from named, allowlisted columns. Never use SELECT * or a table dump.
