import 'server-only';

// Server side only: the bot token must never reach the browser.

export type TelegramAction = 'Created' | 'Updated' | 'Deactivated' | 'Activated' | 'Error';
export const TELEGRAM_ACTIONS: TelegramAction[] = ['Created', 'Updated', 'Deactivated', 'Activated', 'Error'];

export interface TelegramEvent {
  action: TelegramAction;
  type: string;
  date: string;
  description: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  monthlyIncome: number;
  monthlyExpense: number;
  error: string;
}

const EMOJI: Record<TelegramAction, string> = { Created: '📝', Updated: '✏️', Deactivated: '🗑️', Activated: '✅', Error: '⚠️' };

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export function formatTelegramMessage(e: TelegramEvent): string {
  const lines = [`<b>${EMOJI[e.action]} Expense Report ${e.action}</b>`, ''];
  if (e.action === 'Error') {
    lines.push(`❌ <b>Error:</b> ${escapeHtml(e.error || 'Unknown error')}`);
  } else {
    const amount = e.currency === 'KHR' ? `${e.amount.toLocaleString('en-US')} KHR` : money(e.amount);
    lines.push(
      `${e.type === 'Income' ? '💰' : '💸'} <b>Type:</b> ${escapeHtml(e.type || 'N/A')}`,
      `📅 <b>Date:</b> ${escapeHtml(e.date || 'N/A')}`,
      `💬 <b>Description:</b> ${escapeHtml(e.description || 'N/A')}`,
      `💵 <b>Amount:</b> ${amount}`,
      `💳 <b>Method:</b> ${escapeHtml(e.paymentMethod || 'N/A')}`
    );
  }
  lines.push(
    '',
    '--------------------------',
    '📊 <b>Monthly Summary</b>',
    `🟢 <b>Income:</b> ${money(e.monthlyIncome)}`,
    `🔴 <b>Expense:</b> ${money(e.monthlyExpense)}`,
    `⚖️ <b>Balance:</b> ${money(e.monthlyIncome - e.monthlyExpense)}`
  );
  return lines.join('\n');
}

/** Never throws. Returns whether Telegram accepted the message. */
export async function sendTelegram(text: string, isError: boolean): Promise<{ sent: boolean; reason?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { sent: false, reason: 'not configured' };

  const topic = Number(isError ? process.env.TELEGRAM_ERROR_TOPIC_ID : process.env.TELEGRAM_TOPIC_ID);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        ...(topic > 0 && { message_thread_id: topic }),
        text,
        parse_mode: 'HTML',
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return { sent: true };
    const body = await res.json().catch(() => ({}));
    console.warn('[telegram] message refused:', res.status, body?.description || '');
    return { sent: false, reason: 'refused by Telegram' };
  } catch (err: any) {
    // Log the kind of failure only: the error can contain the URL, which holds the token.
    console.warn('[telegram] message not sent:', err?.name || 'network error');
    return { sent: false, reason: 'could not reach Telegram' };
  }
}
