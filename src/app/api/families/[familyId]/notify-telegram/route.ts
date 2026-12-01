import { NextRequest, NextResponse } from 'next/server';
import { verifyFamilyAccess } from '@/lib/verifyFamilyAccess';
import { formatTelegramMessage, sendTelegram, TELEGRAM_ACTIONS, TelegramAction } from '@/lib/telegram';

export const runtime = 'nodejs';

const text = (v: unknown, max: number) => String(v ?? '').slice(0, max);
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The message is built here from known fields, so callers cannot post free text through the bot. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ familyId: string }> }
) {
  try {
    const { familyId } = await params;
    await verifyFamilyAccess(req, familyId);
  } catch {
    return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = body?.action as TelegramAction;
  if (!TELEGRAM_ACTIONS.includes(action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });

  const data = body?.data || {};
  const message = formatTelegramMessage({
    action,
    type: text(data.Type, 20),
    date: text(data.Date, 20),
    description: text(data.Description, 500),
    amount: Math.abs(num(data.Amount)),
    currency: text(data.Currency, 5),
    paymentMethod: text(data['Payment Method'] ?? data['Payment_Method'], 100),
    monthlyIncome: num(body?.stats?.monthlyIncome),
    monthlyExpense: num(body?.stats?.monthlyExpense),
    error: text(body?.error, 300),
  });

  return NextResponse.json(await sendTelegram(message, action === 'Error'));
}
