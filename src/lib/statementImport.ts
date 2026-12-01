import ExcelJS from 'exceljs';

export interface StatementRow {
  ref: string;
  date: string; // YYYY-MM-DD
  type: 'Income' | 'Expense';
  amount: number;
  currency: string;
  payee: string;
  remark: string;
  description: string;
  category: string;
}

export type RowStatus = 'new' | 'duplicate' | 'check';

export interface RowMatch {
  status: RowStatus;
  reason?: string;
  matchedId?: string;
  matchedDescription?: string;
}

export interface ExistingExpense {
  id: string;
  date: string;
  type: string;
  amount: number;
  status: string;
  description: string;
  importRef: string;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const HEADERS = ['date', 'description', 'reference number', 'currency', 'money in', 'money out'] as const;

/** "01-NOV-26 12:59:12 AM" -> "2026-11-01" ('' when it is not a statement date). */
export function parseStatementDate(raw: string): string {
  const m = raw.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})\b/);
  if (!m) return '';
  const month = MONTHS.indexOf(m[2].toUpperCase()) + 1;
  if (!month) return '';
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function parseAmount(raw: string): number {
  const n = Number(raw.replace(/,/g, '').trim() || 0);
  return Number.isFinite(n) ? Math.round(Math.abs(n) * 100) / 100 : 0;
}

function cellText(cell: ExcelJS.Cell): string {
  return cell.value === null || cell.value === undefined ? '' : String(cell.text ?? '');
}

function buildDescription(payee: string, remark: string) {
  if (!remark || payee.toLowerCase().includes(remark.toLowerCase())) return payee;
  return `${payee} (${remark})`;
}

/** Reads a Chip Mong Bank account statement (.xlsx). Throws a readable error when the layout is not recognised. */
export async function parseStatementWorkbook(data: ArrayBuffer): Promise<StatementRow[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data);
  } catch {
    throw new Error('This file could not be opened as an Excel (.xlsx) file.');
  }

  for (const ws of wb.worksheets) {
    let headerRow = 0;
    const col: Record<string, number> = {};
    for (let r = 1; r <= Math.min(ws.rowCount, 30) && !headerRow; r++) {
      const found: Record<string, number> = {};
      ws.getRow(r).eachCell((cell, c) => {
        const name = cellText(cell).trim().toLowerCase();
        if ((HEADERS as readonly string[]).includes(name)) found[name] = c;
      });
      if (HEADERS.every((h) => found[h])) {
        headerRow = r;
        Object.assign(col, found);
      }
    }
    if (!headerRow) continue;

    const rows: StatementRow[] = [];
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (h: (typeof HEADERS)[number]) => cellText(row.getCell(col[h]));
      const date = parseStatementDate(get('date'));
      if (!date) continue;
      const moneyIn = parseAmount(get('money in'));
      const moneyOut = parseAmount(get('money out'));
      if (!moneyIn && !moneyOut) continue;

      const details = get('description');
      const payee = details.split('\n')[0].replace(/[,\s]+$/, '').trim() || 'Bank transaction';
      const remark = (details.match(/^Remark:\s*(.+?)[,\s]*$/im)?.[1] || '').trim();
      const type = moneyIn > 0 ? 'Income' : 'Expense';

      rows.push({
        ref: get('reference number').trim(),
        date,
        type,
        amount: moneyIn || moneyOut,
        currency: get('currency').trim().toUpperCase() || 'USD',
        payee,
        remark,
        description: buildDescription(payee, remark),
        category: '',
      });
    }
    return rows;
  }
  throw new Error('This does not look like a Chip Mong Bank statement: the expected column headings were not found.');
}

const STOP_WORDS = new Set(['payment', 'paid', 'pay', 'for', 'buy', 'the', 'and', 'from', 'with', 'bong', 'oun', 'som', 'to', 'money']);

// Whole-word merchant hints, used only when the family's own history has no answer.
const MERCHANT_HINTS: [RegExp, string[]][] = [
  [/\b(metfone|smart|cellcard|seatel)\b/i, ['Telecommunication', 'Utilities']],
  [/\b(edc|electricite|electricity)\b/i, ['Utilities-Electricity', 'Utilities']],
  [/\b(water supply|ppwsa)\b/i, ['Utility-Water', 'Utilities']],
  [/\b(total|totalenergies|caltex|ptt|tela|passapp|grab|parking)\b/i, ['Transportation']],
  [/\b(pharma|pharmacy|clinic|hospital|dental|medical|u-care)\b/i, ['Health']],
  [/\b(school|university|academy)\b/i, ['Education']],
  [/\b(coffee|cafe|restaurant|bakery|kfc|pizza|burger|noodle|tea|mart|market|supermarket|food)\b/i, ['Food & Drinks']],
];

export type SuggestionSource = 'history' | 'guess' | '';

export interface CategoryHistory {
  date: string;
  type: string;
  description: string;
  category: string;
  amount: number;
  payee?: string;
}

function words(text: string) {
  return [...new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w)))];
}

const payeeKey = (type: string, payee: string) => `${type}|p|${payee.toLowerCase().replace(/\s+/g, ' ').trim()}`;
const bandOf = (amount: number) => [2, 5, 10, 20, 50].filter((limit) => Math.abs(amount) >= limit).length;

/**
 * Picks a category for a statement row from how the family filed earlier entries: the remark's words, then the
 * same payee. When neither is clear it falls back to a merchant hint or the usual category for that amount and
 * reports it as a guess. Only categories in `allowed` are suggested; recent entries count for more.
 */
export function buildCategorySuggester(
  history: CategoryHistory[],
  allowed: { Income: string[]; Expense: string[] },
  asOf: string
) {
  const counts = new Map<string, Map<string, number>>();
  const add = (key: string, category: string, weight: number) => {
    const m = counts.get(key) || new Map<string, number>();
    m.set(category, (m.get(category) || 0) + weight);
    counts.set(key, m);
  };
  const isAllowed = (type: string, category: string) =>
    !!category && (allowed[type as 'Income' | 'Expense'] || []).includes(category);

  history.forEach((h) => {
    if (!isAllowed(h.type, h.category)) return;
    const ageDays = Math.max(0, (Date.parse(asOf) - Date.parse(h.date)) / 86_400_000) || 0;
    const weight = Math.pow(0.5, ageDays / 120);
    words(h.description).forEach((w) => add(`${h.type}|w|${w}`, h.category, weight));
    if (h.payee) add(payeeKey(h.type, h.payee), h.category, weight);
    add(`${h.type}|b|${bandOf(h.amount)}`, h.category, weight);
    add(`${h.type}|all`, h.category, weight);
  });

  const top = (m?: Map<string, number>) => {
    if (!m) return null;
    const total = [...m.values()].reduce((x, y) => x + y, 0);
    const [category, score] = [...m.entries()].sort((x, y) => y[1] - x[1])[0];
    return { category, share: score / total };
  };

  return (row: Pick<StatementRow, 'type' | 'payee' | 'remark' | 'amount'>): { category: string; source: SuggestionSource } => {
    const payee = top(counts.get(payeeKey(row.type, row.payee)));

    const scores = new Map<string, number>();
    let evidence = 0;
    words(row.remark).forEach((w) => {
      const m = counts.get(`${row.type}|w|${w}`);
      if (!m) return;
      const total = [...m.values()].reduce((x, y) => x + y, 0);
      m.forEach((n, c) => scores.set(c, (scores.get(c) || 0) + n / total));
      evidence += total;
    });
    const remark = evidence ? top(scores) : null;

    // One or two old entries are too little to rely on.
    if (remark && remark.share >= 0.6 && evidence >= 1.5) return { category: remark.category, source: 'history' };
    if (payee && payee.share >= 0.6) return { category: payee.category, source: 'history' };

    const hint = MERCHANT_HINTS.find(([re]) => re.test(row.payee));
    const hinted = hint?.[1].find((c) => isAllowed(row.type, c));
    const fallback = hinted
      || payee?.category
      || remark?.category
      || top(counts.get(`${row.type}|b|${bandOf(row.amount)}`))?.category
      || top(counts.get(`${row.type}|all`))?.category
      || '';
    return { category: fallback, source: fallback ? 'guess' : '' };
  };
}

const keyOf = (date: string, type: string, amount: number) =>
  `${date}|${type}|${Math.round(Math.abs(amount) * 100)}`;

function shiftDay(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Compares a whole month of statement rows with the saved expenses. Every saved expense can account for
 * one statement row only, so two equal payments on one day are not mistaken for one.
 */
export function matchStatement(rows: StatementRow[], existing: ExistingExpense[]): RowMatch[] {
  const result: (RowMatch | undefined)[] = rows.map(() => undefined);
  const used = new Set<string>();
  const active = existing.filter((e) => e.status === 'active');
  const inactive = existing.filter((e) => e.status !== 'active');

  const take = (i: number, e: ExistingExpense, status: RowStatus, reason: string) => {
    used.add(e.id);
    result[i] = { status, reason, matchedId: e.id, matchedDescription: e.description };
  };

  // 1. Bank reference saved by an earlier import.
  const byRef = new Map(existing.filter((e) => e.importRef).map((e) => [e.importRef, e]));
  rows.forEach((r, i) => {
    const e = r.ref ? byRef.get(r.ref) : undefined;
    if (!e || used.has(e.id)) return;
    if (e.status === 'active') take(i, e, 'duplicate', 'Already imported (same bank reference)');
    else take(i, e, 'check', 'Imported before, then deactivated');
  });

  // 2. Same date, type and amount, then 3. the same on a deactivated record, then 4. one day apart.
  const pass = (pool: ExistingExpense[], days: number[], status: RowStatus, reason: string) => {
    rows.forEach((r, i) => {
      if (result[i]) return;
      for (const d of days) {
        const key = keyOf(shiftDay(r.date, d), r.type, r.amount);
        const e = pool.find((x) => !used.has(x.id) && keyOf(x.date, x.type, x.amount) === key);
        if (e) return take(i, e, status, reason);
      }
    });
  };
  pass(active, [0], 'duplicate', 'Same date, type and amount');
  pass(inactive, [0], 'check', 'Matches a deactivated record');
  pass(active, [-1, 1], 'check', 'Same amount one day apart');

  return result.map((m) => m || { status: 'new' });
}

export function monthRange(year: number, month: number) {
  const mm = String(month + 1).padStart(2, '0');
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const start = `${year}-${mm}-01`;
  const end = `${year}-${mm}-${String(last).padStart(2, '0')}`;
  return { start, end, from: shiftDay(start, -1), to: shiftDay(end, 1) };
}
