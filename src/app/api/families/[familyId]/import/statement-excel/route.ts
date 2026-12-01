import { NextRequest, NextResponse } from 'next/server';
import { verifyFamilyAccess } from '@/lib/verifyFamilyAccess';
import { getPrisma } from '@/lib/prisma';
import { getBankName } from '@/utils/bankConstants';
import { buildCategorySuggester, matchStatement, monthRange, parseStatementWorkbook } from '@/lib/statementImport';

export const runtime = 'nodejs';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function typeNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => (typeof v === 'string' ? v : v?.name || v?.label || v?.value || ''))
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

/** Reads the uploaded statement and reports which rows are new. Saves nothing. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ familyId: string }> }
) {
  try {
    const { familyId } = await params;
    await verifyFamilyAccess(req, familyId);

    const form = await req.formData();
    const file = form.get('file') as File | null;
    const year = Number(form.get('year'));
    const month = Number(form.get('month'));
    const bankId = String(form.get('bankId') || 'chip-mong');

    if (!file) return NextResponse.json({ error: 'Choose an Excel file first.' }, { status: 400 });
    if (bankId !== 'chip-mong') return NextResponse.json({ error: 'Only Chip Mong Bank statements are supported.' }, { status: 400 });
    if (!file.name.toLowerCase().endsWith('.xlsx')) return NextResponse.json({ error: 'Upload the Excel (.xlsx) statement.' }, { status: 400 });
    if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: 'The file is larger than 5 MB.' }, { status: 400 });
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0 || month > 11) {
      return NextResponse.json({ error: 'Choose a month.' }, { status: 400 });
    }

    let parsed;
    try {
      parsed = await parseStatementWorkbook(await file.arrayBuffer());
    } catch (err: any) {
      return NextResponse.json({ error: err?.message || 'The file could not be read.' }, { status: 400 });
    }

    const range = monthRange(year, month);
    const rows = parsed.filter((r) => r.date >= range.start && r.date <= range.end);
    const prisma = getPrisma();
    const paymentMethod = getBankName(bankId);

    const [expenses, settings] = await Promise.all([
      prisma.expense.findMany({
        where: { familyId, paymentMethod },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.familySettings.findUnique({ where: { familyId } }),
    ]);

    const matches = matchStatement(rows, expenses.filter((e) => e.date >= range.from && e.date <= range.to));

    // Learn the payee of already-entered rows from the whole file, including months that are not being imported.
    const payeeById = new Map<string, string>();
    matchStatement(parsed, expenses).forEach((m, i) => {
      if (m.status === 'duplicate' && m.matchedId) payeeById.set(m.matchedId, parsed[i].payee);
    });

    const active = expenses.filter((e) => e.status === 'active');
    const categories = {
      Expense: typeNames((settings?.config as any)?.expenseTypes),
      Income: typeNames((settings?.config as any)?.incomeTypes),
    };
    if (!categories.Income.length) {
      // No income types are set up: offer the ones used for income in the last six months.
      const since = new Date(Date.UTC(year, month - 5, 1)).toISOString().slice(0, 10);
      categories.Income = [...new Set(active.filter((e) => e.type === 'Income' && e.date >= since && e.category).map((e) => e.category))].sort();
    }

    const suggest = buildCategorySuggester(
      active.map((e) => ({
        date: e.date,
        type: e.type,
        description: e.description,
        category: e.category,
        amount: e.amount,
        payee: payeeById.get(e.id) || (e.extraData as any)?.bankPayee,
      })),
      categories,
      range.end
    );

    return NextResponse.json({
      rows: rows.map((r, i) => {
        const { category, source } = suggest(r);
        return { ...r, category, categorySource: source, ...matches[i] };
      }),
      categories,
      outsideMonth: parsed.length - rows.length,
    });
  } catch (err: any) {
    console.error('[import/statement-excel]', err);
    return NextResponse.json({ error: err?.message || 'The file could not be read.' }, { status: 500 });
  }
}
