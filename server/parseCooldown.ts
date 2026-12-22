/** Minimum delay between Maps parse starts for each subscription tier. */
export function parseCooldownHours(planId: string | null | undefined): number {
  if (planId === 'ultra') return 0;
  if (planId === 'pro') return 3;
  return 6; // Start and legacy/unknown subscriptions
}

export function parseCooldownMessage(planId: string | null | undefined): string {
  return `Следующий парсинг будет доступен через ${parseCooldownHours(planId)} часов после предыдущего запуска.`;
}
