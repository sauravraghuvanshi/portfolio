/** How the admin panel writes numbers and times. */

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "5 minutes ago", "yesterday". */
export function ago(when: number | string): string {
  const seconds = (new Date(when).getTime() - Date.now()) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [["day", 86_400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of steps) if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  return "just now";
}

export const olderThan = (when: number | string, hours: number): boolean => Date.now() - new Date(when).getTime() > hours * 3_600_000;

const date = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", ...options });
  return (when: number | string | Date) => format.format(new Date(when));
};
/** "2 Jan 2027" */
export const fullDay = date({ day: "numeric", month: "short", year: "numeric" });
/** "2 Jan" */
export const shortDay = date({ day: "numeric", month: "short" });
/** "2 Jan, 20:08". The server's clock is in UTC, the owner's is not. */
export const dayAndTime = date({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const number = (value: number): string => whole.format(value);

const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
/** "4.9M" */
export const compact = (value: number): string => short.format(value);

/** "₹1,280", and "₹4.53" where the small change matters. */
export function money(amount: number, currency: string): string {
  const digits = amount > 0 && amount < 20 ? 2 : 0;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
}

/** "0.4 s", "2 min 10 s" */
export function duration(seconds: number): string {
  if (seconds < 0.1) return "under 0.1 s";
  if (seconds < 60) return `${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)} s`;
  const rest = Math.round(seconds % 60);
  return `${Math.floor(seconds / 60)} min${rest ? ` ${rest} s` : ""}`;
}

/** "1 page", "3 pages" */
export const count = (amount: number, one: string, many = `${one}s`): string => `${number(amount)} ${amount === 1 ? one : many}`;
