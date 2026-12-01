export type TelegramAction = 'Created' | 'Updated' | 'Deactivated' | 'Activated' | 'Error';

/**
 * Asks the server to send a Telegram notification. Runs in the background and never throws, so a
 * notification problem cannot block or fail a save. The bot token stays on the server.
 */
export function notifyTelegram(
  familyId: string,
  action: TelegramAction,
  data: Record<string, any>,
  stats: { monthlyIncome: number; monthlyExpense: number },
  error?: string
): void {
  const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
  if (!token) return;
  const { Type, Date: date, Description, Amount, Currency } = data;
  fetch(`/api/families/${familyId}/notify-telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      action,
      data: { Type, Date: date, Description, Amount, Currency, 'Payment Method': data['Payment Method'] ?? data['Payment_Method'] },
      stats: { monthlyIncome: stats.monthlyIncome, monthlyExpense: stats.monthlyExpense },
      error,
    }),
    keepalive: true,
  })
    .then(async (res) => {
      const result = await res.json().catch(() => ({}));
      if (!result.sent) console.warn('Telegram notification not sent:', result.reason || result.error || res.status);
    })
    .catch(() => console.warn('Telegram notification not sent.'));
}
