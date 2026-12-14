import { type ReactNode } from 'react';
import { cn } from '../lib/format';
import { EmptyState, ErrorState, Pagination, TableSkeleton } from './ui';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  className?: string;
  headerClassName?: string;
  align?: 'left' | 'right' | 'center';
}

export function DataTable<T>({
  columns,
  rows,
  loading,
  error,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription,
  emptyAction,
  emptyIcon,
  rowKey,
  onRowClick,
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  className,
  dense,
}: {
  columns: Column<T>[];
  rows: T[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  emptyIcon?: ReactNode;
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (p: number) => void;
  onPageSizeChange?: (ps: number) => void;
  className?: string;
  dense?: boolean;
}) {
  const alignClass = (a?: 'left' | 'right' | 'center') =>
    a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left';

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card',
        className,
      )}
    >
      {loading ? (
        <TableSkeleton rows={6} cols={Math.min(columns.length, 6)} />
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : rows.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} icon={emptyIcon} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max border-collapse">
              <thead className="border-b border-slate-200 bg-slate-50/80">
                <tr>
                  {columns.map((c) => (
                    <th
                      key={c.key}
                      className={cn('th', alignClass(c.align ?? 'left'), c.headerClassName)}
                    >
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={cn('table-row-hover', onRowClick && 'cursor-pointer')}
                  >
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        className={cn(dense ? 'td !py-2' : 'td', alignClass(c.align ?? 'left'), c.className)}
                      >
                        {c.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {page !== undefined && pageSize !== undefined && total !== undefined && onPageChange && (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={onPageChange}
              onPageSizeChange={onPageSizeChange}
            />
          )}
        </>
      )}
    </div>
  );
}
