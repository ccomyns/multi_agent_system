BEGIN;
CREATE SCHEMA cleaner;
SET LOCAL search_path = cleaner, pg_catalog;
CREATE TABLE cleaning_jobs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant text NOT NULL, project text NOT NULL, owner_id text NOT NULL,
 objective text NOT NULL, policy jsonb NOT NULL,
 created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE dataset_revisions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 job bigint NOT NULL REFERENCES cleaning_jobs, name text NOT NULL, kind text NOT NULL,
 manifest jsonb, lineage jsonb NOT NULL, public_sec boolean NOT NULL DEFAULT false,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(job,id)
);
CREATE TABLE aliases (
 job bigint NOT NULL, name text NOT NULL, revision bigint NOT NULL,
 PRIMARY KEY(job,name), FOREIGN KEY(job,revision) REFERENCES dataset_revisions(job,id)
);
CREATE TABLE processing_executions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 job bigint NOT NULL REFERENCES cleaning_jobs, invocation text NOT NULL, spec jsonb NOT NULL,
 input_id bigint NOT NULL, output_id bigint NOT NULL UNIQUE, previous bigint,
 state text NOT NULL DEFAULT 'PLANNING', plan jsonb, error text,
 reserved numeric NOT NULL DEFAULT 0, spent numeric NOT NULL DEFAULT 0,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
 deadline timestamptz NOT NULL, UNIQUE(job,invocation),
 FOREIGN KEY(job,input_id) REFERENCES dataset_revisions(job,id),
 FOREIGN KEY(job,output_id) REFERENCES dataset_revisions(job,id)
);
CREATE TABLE worker_allocations (
 id text PRIMARY KEY, execution bigint NOT NULL REFERENCES processing_executions,
 provider text NOT NULL, state text NOT NULL DEFAULT 'INTENT', external_id text,
 bootstrap text UNIQUE, session text UNIQUE, expires timestamptz, heartbeat timestamptz,
 started timestamptz, registered timestamptz, deadline timestamptz NOT NULL, rate numeric NOT NULL, shape jsonb NOT NULL,
 ended timestamptz, UNIQUE(provider,external_id)
);
CREATE TABLE processing_shards (
 execution bigint NOT NULL REFERENCES processing_executions, n int NOT NULL, manifest jsonb NOT NULL,
 units integer NOT NULL CHECK (units > 0), weight bigint NOT NULL, state text NOT NULL DEFAULT 'PENDING', generation int NOT NULL DEFAULT 0,
 worker text REFERENCES worker_allocations, expiry timestamptz, retry timestamptz NOT NULL DEFAULT now(),
 receipt jsonb, PRIMARY KEY(execution,n), CHECK ((state='SUCCEEDED')=(receipt IS NOT NULL))
);
CREATE INDEX ready ON processing_shards(execution,state,retry);
CREATE INDEX leases ON processing_shards(expiry) WHERE state='RUNNING';
CREATE UNIQUE INDEX one_lease ON processing_shards(worker) WHERE state='RUNNING';
CREATE TABLE shard_attempts (
 execution bigint, n int, generation int, worker text NOT NULL REFERENCES worker_allocations,
 started timestamptz NOT NULL DEFAULT now(), ended timestamptz, error text, receipt jsonb, usage jsonb,
 PRIMARY KEY(execution,n,generation), FOREIGN KEY(execution,n) REFERENCES processing_shards
);
CREATE UNIQUE INDEX winner ON shard_attempts(execution,n) WHERE receipt IS NOT NULL;
CREATE TABLE benchmark_samples (
 execution bigint REFERENCES processing_executions, signature text NOT NULL, metrics jsonb NOT NULL
);
CREATE TABLE outbox (
 execution bigint REFERENCES processing_executions, operation text, payload jsonb NOT NULL,
 delivered timestamptz, retry timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(execution,operation)
);
CREATE TABLE workflows (
 job bigint REFERENCES cleaning_jobs, request text, source text NOT NULL, instructions text NOT NULL,
 source_revision bigint NOT NULL REFERENCES dataset_revisions, error text, stage int NOT NULL DEFAULT 0, current_id bigint REFERENCES processing_executions, cancelled boolean DEFAULT false,
 PRIMARY KEY(job,request)
);
CREATE TABLE publications (
 tenant text, project text, name text, revision bigint REFERENCES dataset_revisions,
 manifest jsonb NOT NULL, PRIMARY KEY(tenant,project,name,revision)
);
CREATE TABLE shared_aliases (
 tenant text, project text, name text, revision bigint,
 PRIMARY KEY(tenant,project,name),
 FOREIGN KEY(tenant,project,name,revision) REFERENCES publications
);
COMMIT;
