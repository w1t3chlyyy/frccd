/** Minimum delay between Maps parse starts for each subscription tier. */
export function parseCooldownHours(planId: string | null | undefined): number {
  if (planId === 'business') return 0;
  if (planId === 'ultra') return 1;
  if (planId === 'pro') return 3;
  return 6; // Start and legacy/unknown subscriptions
}

function hoursLabel(h: number): string {
  const mod10 = h % 10;
  const mod100 = h % 100;
  if (mod10 === 1 && mod100 !== 11) return `${h} час`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${h} часа`;
  return `${h} часов`;
}

export function parseCooldownMessage(planId: string | null | undefined): string {
  const h = parseCooldownHours(planId);
  if (h <= 0) return 'Парсинг доступен без ограничений.';
  return `Следующий парсинг будет доступен через ${hoursLabel(h)} после предыдущего запуска.`;
}
