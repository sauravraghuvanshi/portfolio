import { readData, writeData } from "./data-file";

export interface SignIn {
  at: string;
  ok: boolean;
  address: string;
}

const FILE = "sign-ins";

/** The last 100 attempts, so that a stranger in the admin panel would show. */
export const getSignIns = (): SignIn[] => readData<SignIn[]>(FILE, []);

export function recordSignIn(ok: boolean, address: string): void {
  try {
    writeData(FILE, [{ at: new Date().toISOString(), ok, address }, ...getSignIns()].slice(0, 100));
  } catch (err) {
    // A full disk must not lock the owner out.
    console.error("[auth] Could not record the sign-in:", err);
  }
}
