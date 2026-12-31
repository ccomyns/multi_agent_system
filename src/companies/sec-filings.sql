-- Install once in shared_data after the companies import.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.sec_filings (
  accession_number text PRIMARY KEY CHECK (accession_number ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'),
  form_type text NOT NULL CHECK (form_type IN ('10-K', '10-Q', '8-K')),
  filing_date date NOT NULL,
  source_url text NOT NULL CHECK (source_url LIKE 'https://www.sec.gov/Archives/edgar/data/%'),
  s3_bucket text NOT NULL CHECK (s3_bucket ~ '^[a-z0-9.-]+$'),
  s3_key text NOT NULL CHECK (s3_key = 'data-cleaner/raw/sec-filings/' || form_type ||
    '/' || extract(year FROM filing_date)::int::text || '/' || accession_number || '.html'),
  s3_path text GENERATED ALWAYS AS ('s3://' || s3_bucket || '/' || s3_key) STORED NOT NULL,
  s3_version_id text NOT NULL CHECK (s3_version_id NOT IN ('', 'null')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  ingested_at timestamptz NOT NULL
);

-- Joint filings have one S3 object and several registrants.
CREATE TABLE public.sec_filing_companies (
  company_id text NOT NULL REFERENCES public.companies (company_id),
  accession_number text NOT NULL REFERENCES public.sec_filings (accession_number),
  PRIMARY KEY (company_id, accession_number)
);
CREATE INDEX sec_filing_registrants ON public.sec_filing_companies (accession_number);

CREATE VIEW public.company_sec_filings AS
  SELECT c.company_id, f.*
  FROM public.sec_filing_companies c JOIN public.sec_filings f USING (accession_number);

GRANT SELECT ON public.sec_filings, public.sec_filing_companies, public.company_sec_filings TO company_reader;

CREATE ROLE sec_filing_ingest LOGIN;
GRANT CONNECT ON DATABASE shared_data TO sec_filing_ingest;
GRANT USAGE ON SCHEMA public TO sec_filing_ingest;
GRANT SELECT (company_id, cik) ON public.companies TO sec_filing_ingest;
GRANT INSERT, SELECT ON public.sec_filings, public.sec_filing_companies TO sec_filing_ingest;
COMMIT;
