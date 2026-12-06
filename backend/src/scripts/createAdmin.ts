/**
 * Creates (or resets the password of) an admin account.
 * Usage: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='at-least-12-chars' ADMIN_NAME='You' npm run admin:create -w backend
 * Needs the APPWRITE_* env vars. The password is hashed with PBKDF2 and never stored or logged in plain text.
 */
import { randomUUID } from "node:crypto";
import { AppwriteDb } from "../db/AppwriteDb.ts";
import { hashPassword } from "../services/auth/crypto.ts";

const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`Missing env ${k}`); return v; };
async function main(): Promise<void> {
  const email = need("ADMIN_EMAIL").trim().toLowerCase(); const password = need("ADMIN_PASSWORD");
  if (password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters");
  const db = new AppwriteDb({ endpoint: need("APPWRITE_ENDPOINT"), projectId: need("APPWRITE_PROJECT_ID"), apiKey: need("APPWRITE_API_KEY") }, need("APPWRITE_DATABASE_ID"));
  const passwordHash = await hashPassword(password);
  const existing = await db.getAdminByEmail(email);
  if (existing) { await db.updateUser(existing.id, { passwordHash, accountStatus: "active" }); console.log(`Updated admin ${email}`); return; }
  await db.createUser({ id: randomUUID(), name: process.env["ADMIN_NAME"] ?? null, phone: null, email, role: "admin", accountStatus: "active", passwordHash, createdAt: new Date().toISOString() });
  console.log(`Created admin ${email}`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
