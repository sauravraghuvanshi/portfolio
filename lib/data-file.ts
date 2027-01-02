import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./write-file";

/** Small JSON files that outlive a release: on App Service they sit on the persistent disk, next to the content. */
const fileFor = (name: string) =>
  path.join(process.env.WEBSITE_SITE_NAME ? "/home/data" : path.join(process.cwd(), ".data"), `${name}.json`);

export function readData<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(fileFor(name), "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function writeData(name: string, value: unknown): void {
  fs.mkdirSync(path.dirname(fileFor(name)), { recursive: true });
  writeFileAtomic(fileFor(name), JSON.stringify(value));
}
