"""Read only the requested alumni fields. Requires openpyxl."""
import csv
import json
import sys
from pathlib import Path

from openpyxl import load_workbook


def clean(value):
    return str(value).strip() or None if value is not None else None


def read_people(directory):
    workbook_path, = directory.glob("*.xlsx")
    csv_path, = directory.glob("*.csv")
    workbook = load_workbook(workbook_path, read_only=True, data_only=True)
    try:
        rows = workbook["Alumni"].iter_rows(min_col=2, max_col=5, values_only=True)
        if next(rows) != ("ENVELOPE_PRIMARY", "Year", "Company Name\n(Linkedin)", "Business Title\n(Linkedin)"):
            raise ValueError("Unexpected UVA columns")
        uva = []
        for name, year, company, title in rows:
            if not any((name, year, company, title)):
                continue
            if clean(year) and (not isinstance(year, (float, int)) or year != int(year)):
                raise ValueError("Invalid graduation year")
            uva.append(dict(name=clean(name), grad_year=int(year) if clean(year) else None,
                            company_name=clean(company), business_title=clean(title)))
    finally:
        workbook.close()

    with csv_path.open(encoding="utf-8-sig", newline="") as source:
        nccs = [dict(name=clean(row["name"]), description=row["description"])
                for row in csv.DictReader(source)]
    if not uva or not nccs or any(not row["name"] for row in uva + nccs):
        raise ValueError("Empty directory or missing name")
    return dict(uva=uva, nccs=nccs)


if __name__ == "__main__":
    json.dump(read_people(Path(sys.argv[1])), sys.stdout)
