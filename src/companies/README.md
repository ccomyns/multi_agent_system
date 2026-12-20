# Companies

The Next.js server connects to PostgreSQL over verified TLS as
`company_reader`, which has SELECT access to `public.companies`.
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
