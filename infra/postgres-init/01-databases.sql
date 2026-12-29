-- Database per service (HLD 3). Runs on first start of an empty volume, and again on every `up` through the
-- postgres-databases service, so a database added later also appears in an existing volume. Safe to run twice.
SELECT format('CREATE DATABASE %I', name)
FROM unnest(ARRAY['housevision_identity', 'housevision_project', 'housevision_site', 'housevision_design', 'housevision_estimation', 'housevision_collab', 'housevision_admin', 'housevision_billing', 'housevision_ai', 'housevision_export']) AS name
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = name)
\gexec
