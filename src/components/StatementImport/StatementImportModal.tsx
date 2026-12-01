'use client';

import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dayjs from 'dayjs';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { cn } from '@/lib/NextAdmin/utils';

type RowStatus = 'new' | 'duplicate' | 'check';

interface PreviewRow {
  ref: string;
  date: string;
  type: 'Income' | 'Expense';
  amount: number;
  currency: string;
  payee: string;
  remark: string;
  description: string;
  category: string;
  categorySource: 'history' | 'guess' | '';
  status: RowStatus;
  reason?: string;
  matchedDescription?: string;
  selected: boolean;
}

interface Props {
  familyId: string | null;
  bankId: string;
  bankName: string;
  initialYear: number;
  initialMonth: number;
  onClose: () => void;
  onImported: (year: number, month: number) => void;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS_LABEL: Record<RowStatus, string> = { new: 'New', duplicate: 'Already entered', check: 'Check' };
const STATUS_STYLE: Record<RowStatus, string> = {
  new: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  duplicate: 'bg-gray-200 text-gray-600 dark:bg-dark-3 dark:text-gray-300',
  check: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
};
const FIELD = 'rounded-lg border border-stroke bg-gray-2 px-2 py-1.5 text-sm text-dark outline-none focus:border-primary dark:border-dark-3 dark:bg-dark-2 dark:text-white';

async function readJson(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Something went wrong. Please try again.');
  return data;
}

export function StatementImportModal({
  familyId, bankId, bankName, initialYear, initialMonth, onClose, onImported,
}: Props) {
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [outsideMonth, setOutsideMonth] = useState(0);
  const [show, setShow] = useState<'all' | 'guess' | RowStatus>('all');
  const [categories, setCategories] = useState<{ Income: string[]; Expense: string[] }>({ Income: [], Expense: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const c = { new: 0, duplicate: 0, check: 0, guess: 0, selected: 0, noCategory: 0, income: 0, expense: 0 };
    (rows || []).forEach((r) => {
      c[r.status]++;
      if (r.status !== 'duplicate' && r.categorySource === 'guess') c.guess++;
      if (!r.selected) return;
      c.selected++;
      if (!r.category) c.noCategory++;
      if (r.type === 'Income') c.income += r.amount;
      else c.expense += r.amount;
    });
    return c;
  }, [rows]);

  const authHeader = () => ({ Authorization: `Bearer ${localStorage.getItem('authToken') || ''}` });
  const years = Array.from(new Set([2024, 2025, 2026, new Date().getFullYear(), initialYear])).sort();
  const update = (i: number, patch: Partial<PreviewRow>) =>
    setRows((prev) => prev && prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const upload = async (file: File) => {
    if (!familyId || busy) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('bankId', bankId);
      form.append('year', String(year));
      form.append('month', String(month));
      const data = await readJson(await fetch(`/api/families/${familyId}/import/statement-excel`, {
        method: 'POST', headers: authHeader(), body: form,
      }));
      if (!data.rows?.length) {
        throw new Error(`No ${MONTH_NAMES[month]} ${year} transactions are in this file. Choose the month the statement covers.`);
      }
      setCategories(data.categories);
      setOutsideMonth(data.outsideMonth || 0);
      setRows(data.rows.map((r: any) => ({ ...r, selected: r.status === 'new' })));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    if (!familyId || !rows || busy) return;
    if (rows.some((r) => r.selected && !r.description.trim())) {
      setError('Every ticked row needs a description.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await readJson(await fetch(`/api/families/${familyId}/import/statement-excel/confirm`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, month, bankId, rows }),
      }));
      setResult(data);
      onImported(year, month);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const visible = (rows || []).map((r, i) => ({ r, i })).filter(({ r }) =>
    show === 'all' || (show === 'guess' ? r.status !== 'duplicate' && r.categorySource === 'guess' : r.status === show));

  // Rendered in <body> so the sidebar and header cannot cover it.
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3" role="dialog" aria-modal="true" aria-label="Import bank statement">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-gray-dark">
        <div className="flex items-start justify-between border-b border-stroke px-6 py-4 dark:border-dark-3">
          <div>
            <h2 className="text-lg font-bold text-dark dark:text-white">Import {bankName} statement</h2>
            <p className="text-sm text-dark-5">
              {result ? 'Done' : rows ? `${MONTH_NAMES[month]} ${year}: check the rows, then save` : 'Choose the month, then upload the Excel statement'}
            </p>
          </div>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="text-2xl leading-none text-dark-5 hover:text-dark dark:hover:text-white">×</button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {error && <div role="alert" className="mb-4 rounded-lg bg-red-100 p-3 text-sm font-medium text-red-700 dark:bg-red-900/40 dark:text-red-200">{error}</div>}

          {result ? (
            <div className="py-12 text-center text-dark dark:text-white">
              <p className="text-xl font-bold">{result.imported} transactions saved</p>
              {result.skipped > 0 && <p className="mt-2 text-sm text-dark-5">{result.skipped} were already entered, so they were not saved again.</p>}
            </div>
          ) : !rows ? (
            <div className="space-y-4">
              <div className="flex gap-3">
                <select aria-label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))} className={FIELD}>
                  {MONTH_NAMES.map((m, i) => <option key={m} value={i}>{m}</option>)}
                </select>
                <select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className={FIELD}>
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) upload(f); }}
                className="flex w-full flex-col items-center rounded-xl border-2 border-dashed border-stroke p-12 text-dark hover:border-primary dark:border-dark-3 dark:text-white"
              >
                <UploadFileIcon className="text-primary" style={{ fontSize: 48 }} />
                <span className="mt-3 font-semibold">{busy ? 'Reading the file...' : 'Click or drop the Excel (.xlsx) statement here'}</span>
                <span className="mt-1 text-sm text-dark-5">Nothing is saved until you confirm.</span>
              </button>
              <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
            </div>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
                {(['all', 'new', 'guess', 'check', 'duplicate'] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => setShow(s)}
                    className={cn('rounded-full border px-3 py-1 font-medium', show === s ? 'border-primary bg-primary text-white' : 'border-stroke text-dark dark:border-dark-3 dark:text-white')}
                  >
                    {s === 'all' ? `All ${rows.length}` : s === 'guess' ? `Category guessed ${counts.guess}` : `${STATUS_LABEL[s]} ${counts[s]}`}
                  </button>
                ))}
                {outsideMonth > 0 && <span className="text-dark-5">{outsideMonth} rows outside this month were left out.</span>}
              </div>
              <div className="overflow-x-auto rounded-xl border border-stroke dark:border-dark-3">
                <table className="w-full min-w-[900px] text-sm text-dark dark:text-white">
                  <thead className="bg-gray-2 text-left dark:bg-dark-2">
                    <tr>
                      <th className="p-2">Save</th><th className="p-2">Date</th><th className="p-2">Description</th><th className="p-2">Category</th>
                      <th className="p-2 text-right">Amount</th><th className="p-2">Type</th><th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(({ r, i }) => {
                      const locked = r.status === 'duplicate';
                      const list = categories[r.type];
                      const options = r.category && !list.includes(r.category) ? [r.category, ...list] : list;
                      return (
                        <tr key={r.ref || i} className={cn('border-t border-stroke align-top dark:border-dark-3', locked && 'opacity-60')}>
                          <td className="p-2">
                            <input type="checkbox" aria-label={`Save ${r.description}`} checked={r.selected} disabled={locked} onChange={(e) => update(i, { selected: e.target.checked })} className="mt-2 h-4 w-4" />
                          </td>
                          <td className="whitespace-nowrap p-2 pt-3">{dayjs(r.date).format('DD MMM')}</td>
                          <td className="p-2">
                            {locked ? <span className="block pt-1">{r.payee}</span> : (
                              <>
                                <input aria-label="Description" value={r.description} onChange={(e) => update(i, { description: e.target.value })} className={cn(FIELD, 'w-full min-w-[260px]')} />
                                {r.description !== r.payee && <span className="mt-1 block text-xs text-dark-5">Bank: {r.payee}</span>}
                              </>
                            )}
                            {r.matchedDescription && <span className="mt-1 block text-xs text-dark-5">Saved as: {r.matchedDescription}</span>}
                          </td>
                          <td className="p-2">
                            {locked ? null : (
                              <select aria-label="Category" value={r.category} onChange={(e) => update(i, { category: e.target.value, categorySource: '' })} className={cn(FIELD, r.categorySource === 'guess' && 'border-amber-500')}>
                                <option value="">Select Category</option>
                                {options.map((c) => <option key={c} value={c}>{c}</option>)}
                              </select>
                            )}
                            {!locked && r.categorySource === 'guess' && <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">Guess, please check</span>}
                          </td>
                          <td className="whitespace-nowrap p-2 pt-3 text-right font-semibold">{r.currency === 'USD' ? '$' : `${r.currency} `}{r.amount.toFixed(2)}</td>
                          <td className="p-2 pt-3">{r.type}</td>
                          <td className="p-2 pt-3">
                            <span className={cn('whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_STYLE[r.status])}>{STATUS_LABEL[r.status]}</span>
                            {r.reason && <span className="mt-1 block text-xs text-dark-5">{r.reason}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-stroke px-6 py-4 dark:border-dark-3">
          {rows && !result && (
            <p className="mr-auto text-sm text-dark-5">
              {counts.selected} ticked: income ${counts.income.toFixed(2)}, expense ${counts.expense.toFixed(2)}
              {counts.noCategory > 0 && `, ${counts.noCategory} without a category`}
            </p>
          )}
          {rows && !result && <button onClick={() => { setRows(null); setError(''); }} disabled={busy} className="rounded-lg border border-stroke px-4 py-2 text-sm font-medium text-dark dark:border-dark-3 dark:text-white">Back</button>}
          <button onClick={onClose} disabled={busy} className="rounded-lg border border-stroke px-4 py-2 text-sm font-medium text-dark dark:border-dark-3 dark:text-white">{result ? 'Close' : 'Cancel'}</button>
          {rows && !result && (
            <button onClick={save} disabled={busy || !counts.selected} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {busy ? 'Saving...' : `Save ${counts.selected} transactions`}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
