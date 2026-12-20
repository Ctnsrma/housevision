# ADR-004 Polyglot persistence
Status: accepted. PostgreSQL by default (integrity, joins, money). MongoDB only for layout documents and notifications. Redis for ephemeral data. S3 for files. pgvector for embeddings. Design saves: Mongo immutable doc then PG txn with outbox row; PG is the truth.
