"use client";

import { ChevronLeft, ChevronRight, Table2 } from "lucide-react";
import { useMemo } from "react";

import type { DatabaseTablePage } from "@/lib/database-types";

const ROW_NUMBER_COLUMN_WIDTH = 54;
const CONTENT_WEIGHT_SHARE = 0.75;

function cellTextLength(value: string | null) {
  if (value === null) return 0;
  return String(value).replace(/\s+/g, " ").trim().length;
}

function calculateColumnWidths(table: DatabaseTablePage) {
  const { columns } = table;
  if (columns.length === 0) return [];

  const weights = columns.map((column) => {
    const contentLength = table.rows.reduce(
      (total, row) => total + cellTextLength(row[column.name]),
      0,
    );
    const averageContentLength = table.rows.length > 0
      ? contentLength / table.rows.length
      : 0;

    // Square-root scaling keeps the ordering content-driven without allowing a
    // single unusually verbose field to make every other column unusably narrow.
    return Math.sqrt(Math.max(column.name.trim().length, averageContentLength, 1));
  });
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  const equalShare = (1 - CONTENT_WEIGHT_SHARE) / columns.length;

  return weights.map((weight) => (equalShare + CONTENT_WEIGHT_SHARE * (weight / totalWeight)) * 100);
}

export function DatabaseTable({ name, table, onPageChange }: {
  name: string;
  table: DatabaseTablePage;
  onPageChange: (page: number) => void;
}) {
  const { rows, columns, page, pageSize, hasMore } = table;
  const columnWidths = useMemo(() => calculateColumnWidths(table), [table]);
  const start = (page - 1) * pageSize;

  return (
    <section className="result-sheet" aria-label={`${name} database table`}>
      <div className="result-sheet-summary">
        <div>
          <Table2 size={15} aria-hidden="true" />
          <strong>{name}</strong>
        </div>
        <span>Read-only · {pageSize} rows per page</span>
      </div>

      {table.rows.length === 0 ? (
        <div className="result-empty-table">
          <Table2 size={22} strokeWidth={1.6} aria-hidden="true" />
          <strong>No rows were found</strong>
          <span>The table schema was created successfully, but it contains no records.</span>
        </div>
      ) : (
        <div className="result-grid-scroll">
          <table className="result-grid">
            <colgroup>
              <col className="result-row-number-column" />
              {columns.map((column, index) => (
                <col
                  key={column.name}
                  style={{
                    width: `calc(${columnWidths[index]}% - ${ROW_NUMBER_COLUMN_WIDTH * columnWidths[index] / 100}px)`,
                  }}
                />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="result-row-number" aria-label="Row number">#</th>
                {columns.map((column) => <th key={column.name}>{column.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={start + rowIndex}>
                  <th className="result-row-number" scope="row">{start + rowIndex + 1}</th>
                  {columns.map((column) => (
                    <td key={column.name} className="result-cell-text">
                      {row[column.name] ?? <span className="result-null">NULL</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <footer className="result-pagination">
        <span>
          {rows.length ? `Rows ${(start + 1).toLocaleString()}–${(start + rows.length).toLocaleString()}` : "No rows on this page"}
        </span>
        <div>
          <button
            type="button"
            aria-label="Previous result page"
            disabled={page === 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <span>Page {page.toLocaleString()}</span>
          <button
            type="button"
            aria-label="Next result page"
            disabled={!hasMore}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </section>
  );
}
