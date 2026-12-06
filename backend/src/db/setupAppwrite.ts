/**
 * One-off, idempotent provisioning of the Appwrite database from schema.ts.
 * UNTESTED against a live Appwrite project: node-appwrite's method signatures changed between
 * major versions (positional vs object parameters). Run against a throwaway project first and
 * adjust the calls below to the installed SDK version if it complains.
 *
 * Usage: set APPWRITE_* env vars, then `npm run db:setup -w backend`.
 */
import { Client, Databases } from "node-appwrite";
import { COLLECTIONS, DEFAULT_SETTINGS, settingDocId } from "./schema.ts";

const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`Missing env ${k}`); return v; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const exists = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: number }).code === 409;

async function main(): Promise<void> {
  const client = new Client().setEndpoint(need("APPWRITE_ENDPOINT")).setProject(need("APPWRITE_PROJECT_ID")).setKey(need("APPWRITE_API_KEY"));
  const db = new Databases(client);
  const dbId = need("APPWRITE_DATABASE_ID");

  try { await db.create(dbId, "starlink-mtaani"); } catch (e) { if (!exists(e)) throw e; }

  for (const c of COLLECTIONS) {
    // Empty permission list = server-only (API key). Customers never touch Appwrite directly.
    try { await db.createCollection(dbId, c.id, c.name, [], false); } catch (e) { if (!exists(e)) throw e; }
    for (const a of c.attributes) {
      try {
        if (a.type === "string") await db.createStringAttribute(dbId, c.id, a.key, a.size ?? 64, a.required ?? false, undefined, a.array ?? false);
        else if (a.type === "integer") await db.createIntegerAttribute(dbId, c.id, a.key, a.required ?? false);
        else await db.createBooleanAttribute(dbId, c.id, a.key, false, typeof a.default === "boolean" ? a.default : undefined);
      } catch (e) { if (!exists(e)) throw e; }
    }
    console.log(`attributes queued: ${c.id}`);
  }

  console.log("waiting for attributes to become available...");
  await sleep(15_000); // Appwrite builds attributes asynchronously; indexes need them ready.

  for (const c of COLLECTIONS) {
    for (const ix of c.indexes) {
      try { await db.createIndex(dbId, c.id, ix.key, ix.type as never, ix.attributes, ix.orders); }
      catch (e) { if (!exists(e)) console.warn(`index ${c.id}.${ix.key} failed (retry the script once attributes finish):`, (e as Error).message); }
    }
  }

  for (const [name, value] of Object.entries(DEFAULT_SETTINGS)) {
    try { await db.createDocument(dbId, "system_settings", settingDocId(name), { settingName: name, settingValue: value, updatedAt: new Date().toISOString() }); }
    catch (e) { if (!exists(e)) throw e; }
  }
  console.log("done");
}
main().catch((e) => { console.error(e); process.exit(1); });
