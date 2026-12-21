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
