/** YYYY-MM-DD in UTC, so a day starts at the same moment wherever the server runs. */
export const dayKey = (date: Date = new Date()): string => date.toISOString().slice(0, 10);
