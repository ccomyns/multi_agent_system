# Companies

The Next.js server connects to PostgreSQL over verified TLS as
`company_reader`, which has SELECT access to `public.companies` and the portfolio data described below.
The browser only calls the admin API. Keep the password server-side.

Terraform and the running app do not need the CSV. To test the importer
with generated records, run these commands from the repository root with
Node 24.

```sh
npm --prefix src/companies ci
npm --prefix src/companies test
```

The RDS endpoint accepts TCP connections on port 5432 from all IPv4
addresses. Anyone can attempt to sign in. RDS PostgreSQL 18 requires TLS
by default. Both clients verify the server certificate and use separate
40-character passwords. Restrict the security group to trusted source
addresses if public access is no longer necessary.

## Optional manual import

Only run this for a new database or an intentional refresh. Put companies.csv
in the repository root and configure POSTGRESQL_CA_BUNDLE_PATH in
admin/.env.local with the absolute path to the RDS CA bundle. Install the
importer dependencies as above. Supply these environment variables securely
to the importer process.

- SHARED_DATA_HOST from the shared_data_host Terraform output
- SHARED_ADMIN_PASSWORD for sharedadmin
- COMPANY_READER_PASSWORD for company_reader

Run `cd src/companies && node import.js` from the repository root.
This upserts rows by company_id, sets the reader password to the supplied
value, and writes only the host and reader password to admin/.env.local.
Use the existing reader password to avoid disrupting other clients. Restart
Next.js after configuration changes. Removing a row from the file leaves
its database record in place. Retain a separate source backup if you need
to recreate the dataset later.

## Portfolio seed

After loading public companies, run the one-time portfolio import from
`src/companies` with Node 24 and SHARED_ADMIN_PASSWORD supplied securely.

```sh
node --env-file=../../admin/.env.local portfolio.js /path/to/company_data_seed
```

This checks the three portfolio CSVs against manifest.json and creates the
tables and views in a transaction. It fails if they already exist.
The public companies in RDS are the reference for screening. Duplicate IDs
abort the import. Matching website hosts, similar normalized names or aliases,
and public_unverified statuses are retained in private_company_seed with a
review_reason and excluded from the reader views. Screening can flag distinct
companies. Reassess these flags if public listings change. The private_companies
view also checks public IDs at query time.

The dashboard reads private_companies, investment_firms and firm_portfolio.
Portfolio counts reflect visible links. Status comes from the seed and may
reflect website availability alone.

## People directories

The local admin dashboard uses a separate people_reader login for the people
schema in shared_data. Keep dashboard access restricted to authorized users.
Each directory loads its requested fields into the browser for local search.
The source workbook and CSV belong in the ignored people_data directory.

For a new database only, install openpyxl for Python 3 and configure the
shared RDS host and CA bundle as above. Set PEOPLE_READER_PASSWORD in
admin/.env.local to a new random 32-byte value encoded as 64 lowercase hex
characters. Supply SHARED_ADMIN_PASSWORD securely to the import process.
Run from src/companies with Node 24 after installing the package dependencies.

```sh
node --env-file=../../admin/.env.local people.js ../../people_data
```

The importer creates the schema, tables and reader in one transaction.
It preserves the August 2024 snapshot date, stores missing fields as NULL
and retains full NCCS descriptions. The dashboard limits the preview to
eight lines. The import fails if the schema or role already exists.

## Archived SEC filings

Install `sec-filings.sql` once as the owner of the centralized `shared_data`
database after the companies import. Set a unique password for the new
`sec_filing_ingest` login through an administrator session. Supply it only to
the sync process as `SEC_FILING_INGEST_PASSWORD`. The admin app continues to use
`company_reader`.

Run the following with Node 24 from the repository root with
`SHARED_DATA_HOST`, `POSTGRESQL_CA_BUNDLE_PATH`, `SHARED_DATA_BUCKET` and the
ingestion password in the environment. The bucket must match the downloader.

```sh
node src/companies/sec-filings.js /path/to/transfer-directory --watch
```

The directory contains the SEC HTML downloader's `transfer.sqlite` and
`status.json`. The sync reads only completed upload receipts, including
late retries. It polls every 30 seconds and finishes after a final pass on
COMPLETE, STOPPED or REVIEW_REQUIRED. After a reboot, resume the downloader
and relaunch the sync against the same directory. Omit `--watch` for a single
pass. Replaying the same immutable receipts is safe. Check the process logs
for write errors such as missing company CIKs. The sync retries a failed
batch on the next poll.

Each accession has one record in `public.sec_filings`. The indexed
`public.sec_filing_companies` table links that record to every registrant
matched by company CIK. The admin Filings tab reads the joined view.
Use the stored version ID with the bucket and key for a version-specific
S3 request. The full S3 URI is a locator and grants no access.

```sql
SELECT form_type, filing_date, accession_number, s3_path, s3_version_id
FROM public.company_sec_filings
WHERE company_id = $1
ORDER BY filing_date DESC, accession_number DESC;
```
