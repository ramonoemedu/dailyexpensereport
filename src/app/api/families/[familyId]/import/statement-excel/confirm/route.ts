import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { verifyFamilyAccess } from '@/lib/verifyFamilyAccess';
import { getPrisma } from '@/lib/prisma';
import { rebuildMonthReport, rebuildBankReport } from '@/lib/dashboardReport';
import { getBankName } from '@/utils/bankConstants';
import { matchStatement, monthRange, StatementRow } from '@/lib/statementImport';

export const runtime = 'nodejs';

const MAX_ROWS = 3000;

/**
 * Saves the ticked rows. The client sends the whole month, not just the ticked rows, because the duplicate
 * check pairs saved expenses with statement rows one by one and needs all of them.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ familyId: string }> }
) {
  try {
    const { familyId } = await params;
    await verifyFamilyAccess(req, familyId);

    const body = await req.json();
    const year = Number(body?.year);
    const month = Number(body?.month);
    const bankId = String(body?.bankId || 'chip-mong');
    const input: any[] = Array.isArray(body?.rows) ? body.rows : [];

    if (bankId !== 'chip-mong') return NextResponse.json({ error: 'Only Chip Mong Bank statements are supported.' }, { status: 400 });
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0 || month > 11) {
      return NextResponse.json({ error: 'Choose a month.' }, { status: 400 });
    }
    if (!input.length || input.length > MAX_ROWS) return NextResponse.json({ error: 'No transactions to import.' }, { status: 400 });

    const range = monthRange(year, month);
    const rows: (StatementRow & { selected: boolean })[] = input.map((r) => ({
      ref: String(r?.ref || '').trim(),
      date: String(r?.date || ''),
      type: r?.type === 'Income' ? 'Income' : 'Expense',
      amount: Math.round(Number(r?.amount) * 100) / 100,
      currency: r?.currency === 'KHR' ? 'KHR' : 'USD',
      payee: String(r?.payee || '').slice(0, 300),
      remark: '',
      description: String(r?.description || '').trim().slice(0, 500),
      category: String(r?.category || '').trim().slice(0, 100),
      selected: r?.selected === true,
    }));

    const invalid = rows.find(
      (r) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || r.date < range.start || r.date > range.end ||
        !(r.amount > 0) || (r.selected && !r.description)
    );
    if (invalid) {
      return NextResponse.json(
        { error: `Check the row on ${invalid.date || 'an unknown date'}: it needs a date in this month, an amount and a description.` },
        { status: 400 }
      );
    }

    const paymentMethod = getBankName(bankId);
    const now = new Date();

    const { imported, skipped } = await getPrisma().$transaction(async (tx) => {
      // One import per family at a time, so a double click cannot save rows twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`statement-import:${familyId}`}))`;

      const existing = await tx.expense.findMany({
        where: { familyId, paymentMethod, date: { gte: range.from, lte: range.to } },
        select: { id: true, date: true, type: true, amount: true, status: true, description: true, importRef: true },
        orderBy: { createdAt: 'asc' },
      });
      const matches = matchStatement(rows, existing);
      const selected = rows.map((r, i) => ({ r, status: matches[i].status })).filter((x) => x.r.selected);
      const toSave = selected.filter((x) => x.status !== 'duplicate').map((x) => x.r);

      if (toSave.length) {
        await tx.expense.createMany({
          data: toSave.map((r) => ({
            id: randomUUID(),
            familyId,
            date: r.date,
            amount: r.amount,
            currency: r.currency,
            type: r.type,
            description: r.description,
            category: r.category,
            paymentMethod,
            status: 'active',
            importRef: r.ref,
            extraData: { bankPayee: r.payee },
            createdAt: now,
            updatedAt: now,
          })),
        });
      }
      return { imported: toSave.length, skipped: selected.length - toSave.length };
    }, { timeout: 20_000 });

    if (imported) {
      await Promise.allSettled([
        rebuildMonthReport(familyId, year, month),
        rebuildBankReport(familyId, bankId, year, month),
      ]);
    }

    return NextResponse.json({ imported, skipped });
  } catch (err: any) {
    console.error('[import/statement-excel/confirm]', err);
    return NextResponse.json({ error: err?.message || 'Import failed.' }, { status: 500 });
  }
}
