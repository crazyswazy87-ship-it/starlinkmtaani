
/**
 * STARLINK MTAANI
 * Appwrite TablesDB Provisioning
 *
 * Appwrite node-appwrite v33
 *
 * Features:
 * - Uses existing Appwrite database.
 * - Creates or reuses tables.
 * - Creates or reuses columns.
 * - Creates or reuses indexes.
 * - Preserves existing resources.
 * - Seeds default system settings.
 * - Safe to rerun.
 *
 * Run from backend:
 * npm run db:setup
 */

import {
  Client,
  TablesDB,
  TablesDBIndexType,
  OrderBy,
} from "node-appwrite";

import {
  COLLECTIONS,
  DEFAULT_SETTINGS,
  settingDocId,
} from "./schema.ts";

import type {
  Attr,
  Index as SchemaIndex,
} from "./schema.ts";

// =====================================================
// CONFIGURATION
// =====================================================

const POLL_INTERVAL_MS = 2000;
const RESOURCE_TIMEOUT_MS = 120_000;

function requiredEnv(key: string): string {
  const value = process.env[key]?.trim();

  if (!value) {
    throw new Error(
      `Missing environment variable: ${key}`
    );
  }

  return value;
}

const DATABASE_ID = requiredEnv("APPWRITE_DATABASE_ID");

// =====================================================
// ERROR HANDLING
// =====================================================

function errorCode(error: unknown): number | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error
  ) {
    const code = Number(
      (error as { code: unknown }).code
    );

    return Number.isFinite(code)
      ? code
      : undefined;
  }

  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

function isNotFound(error: unknown): boolean {
  return errorCode(error) === 404;
}

function isConflict(error: unknown): boolean {
  return errorCode(error) === 409;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

// =====================================================
// APPWRITE CLIENT
// =====================================================

const client = new Client()
  .setEndpoint(requiredEnv("APPWRITE_ENDPOINT"))
  .setProject(requiredEnv("APPWRITE_PROJECT_ID"))
  .setKey(requiredEnv("APPWRITE_API_KEY"));

const tablesDB = new TablesDB(client);

// =====================================================
// INDEX TYPE CONVERSION
// =====================================================

const INDEX_TYPES: Record<
  SchemaIndex["type"],
  TablesDBIndexType
> = {
  key: TablesDBIndexType.Key,
  unique: TablesDBIndexType.Unique,
  fulltext: TablesDBIndexType.Fulltext,
};

function convertIndexType(
  type: SchemaIndex["type"]
): TablesDBIndexType {
  return INDEX_TYPES[type];
}

function convertOrders(
  orders: SchemaIndex["orders"]
): OrderBy[] | undefined {
  if (!orders || orders.length === 0) {
    return undefined;
  }

  return orders.map((order): OrderBy => {
    switch (order) {
      case "ASC":
        return OrderBy.Asc;

      case "DESC":
        return OrderBy.Desc;
    }
  });
}

// =====================================================
// RESOURCE WAITING
// =====================================================

type ResourceStatus = {
  status?: string;
};

async function waitUntilAvailable(
  resourceName: string,
  getResource: () => Promise<ResourceStatus>
): Promise<void> {
  const startedAt = Date.now();

  while (
    Date.now() - startedAt < RESOURCE_TIMEOUT_MS
  ) {
    const resource = await getResource();

    if (resource.status === "available") {
      return;
    }

    if (
      resource.status === "failed" ||
      resource.status === "stuck"
    ) {
      throw new Error(
        `${resourceName} entered status "${resource.status}".`
      );
    }

    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error(
    `Timed out waiting for ${resourceName}.`
  );
}

// =====================================================
// 1. VERIFY DATABASE
// =====================================================

async function verifyDatabase(): Promise<void> {
  console.log(
    "\n[1/7] Verifying Appwrite database..."
  );

  try {
    const database = await tablesDB.get({
      databaseId: DATABASE_ID,
    });

    console.log(`Connected: ${database.name}`);
    console.log(`Database ID: ${database.$id}`);
  } catch (error) {
    throw new Error(
      `Cannot access database "${DATABASE_ID}". ` +
      `Check database ID and API key permissions. ` +
      errorMessage(error)
    );
  }
}

// =====================================================
// 2. CREATE OR REUSE TABLES
// =====================================================

async function ensureTable(
  tableId: string,
  name: string
): Promise<void> {
  try {
    await tablesDB.getTable({
      databaseId: DATABASE_ID,
      tableId,
    });

    console.log(`  = Table exists: ${tableId}`);
    return;
  } catch (error) {
    if (!isNotFound(error)) {
      throw error;
    }
  }

  try {
    await tablesDB.createTable({
      databaseId: DATABASE_ID,
      tableId,
      name,
      permissions: [],
      rowSecurity: false,
    });

    console.log(`  + Table created: ${tableId}`);
  } catch (error) {
    if (isConflict(error)) {
      console.log(
        `  = Table already exists: ${tableId}`
      );
      return;
    }

    throw new Error(
      `Failed creating table ${tableId}: ` +
      errorMessage(error)
    );
  }
}

async function setupTables(): Promise<void> {
  console.log(
    "\n[2/7] Creating or reusing tables..."
  );

  for (const collection of COLLECTIONS) {
    await ensureTable(
      collection.id,
      collection.name
    );
  }

  console.log(
    `Tables processed: ${COLLECTIONS.length}`
  );
}

// =====================================================
// 3. CREATE OR REUSE COLUMNS
// =====================================================

async function ensureColumn(
  tableId: string,
  attribute: Attr
): Promise<void> {
  const key = attribute.key;

  let existingColumn: Record<string, unknown> | null = null;
  try {
    existingColumn = await tablesDB.getColumn({
      databaseId: DATABASE_ID,
      tableId,
      key,
    }) as unknown as Record<string, unknown>;
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  if (existingColumn) {
    const expectedType = attribute.type === "string"
      ? "varchar"
      : attribute.type;
    const actualType = String(existingColumn["type"] ?? "").toLowerCase();
    const actualSize = existingColumn["size"];
    const actualRequired = existingColumn["required"];
    const actualArray = existingColumn["array"];

    const mismatches: string[] = [];
    if (actualType !== expectedType) {
      mismatches.push(`type expected ${expectedType}, found ${actualType || "unknown"}`);
    }
    if (attribute.type === "string" && actualSize !== attribute.size) {
      mismatches.push(`size expected ${attribute.size ?? 64}, found ${String(actualSize)}`);
    }
    if (actualRequired !== (attribute.required ?? false)) {
      mismatches.push(`required expected ${attribute.required ?? false}, found ${String(actualRequired)}`);
    }
    if (actualArray !== (attribute.array ?? false)) {
      mismatches.push(`array expected ${attribute.array ?? false}, found ${String(actualArray)}`);
    }
    if (mismatches.length) {
      throw new Error(
        `Schema mismatch for ${tableId}.${key}: ${mismatches.join("; ")}. ` +
        "Appwrite column migrations must be performed explicitly; refusing to continue."
      );
    }

    console.log(`    = Column verified: ${key}`);
    return;
  }

  const required = attribute.required ?? false;
  const array = attribute.array ?? false;

  try {
    switch (attribute.type) {
      case "string": {
        const size = attribute.size ?? 64;

        if (
          !Number.isInteger(size) ||
          size < 1 ||
          size > 16383
        ) {
          throw new Error(
            `Invalid string size for ${tableId}.${key}: ${size}`
          );
        }

        const defaultValue =
          typeof attribute.default === "string"
            ? attribute.default
            : undefined;

        await tablesDB.createVarcharColumn({
          databaseId: DATABASE_ID,
          tableId,
          key,
          size,
          required,
          array,
          ...(defaultValue !== undefined
            ? { default: defaultValue }
            : {}),
        });

        break;
      }

      case "integer": {
        const defaultValue =
          typeof attribute.default === "number"
            ? attribute.default
            : undefined;

        await tablesDB.createIntegerColumn({
          databaseId: DATABASE_ID,
          tableId,
          key,
          required,
          array,
          ...(defaultValue !== undefined
            ? { default: defaultValue }
            : {}),
        });

        break;
      }

      case "boolean": {
        const defaultValue =
          typeof attribute.default === "boolean"
            ? attribute.default
            : undefined;

        await tablesDB.createBooleanColumn({
          databaseId: DATABASE_ID,
          tableId,
          key,
          required,
          array,
          ...(defaultValue !== undefined
            ? { default: defaultValue }
            : {}),
        });

        break;
      }

      default: {
        const unsupported: never = attribute.type;

        throw new Error(
          `Unsupported column type: ${unsupported}`
        );
      }
    }

    console.log(`    + Column created: ${key}`);
  } catch (error) {
    if (isConflict(error)) {
      console.log(
        `    = Column already exists: ${key}`
      );
      return;
    }

    throw new Error(
      `Failed creating ${tableId}.${key}: ` +
      errorMessage(error)
    );
  }
}

async function setupColumns(): Promise<void> {
  console.log(
    "\n[3/7] Creating or reusing columns..."
  );

  for (const collection of COLLECTIONS) {
    console.log(`  Table: ${collection.id}`);

    for (const attribute of collection.attributes) {
      await ensureColumn(
        collection.id,
        attribute
      );
    }
  }
}

// =====================================================
// 4. WAIT FOR COLUMNS
// =====================================================

async function waitForColumns(): Promise<void> {
  console.log(
    "\n[4/7] Waiting for columns..."
  );

  for (const collection of COLLECTIONS) {
    for (const attribute of collection.attributes) {
      await waitUntilAvailable(
        `${collection.id}.${attribute.key}`,
        () =>
          tablesDB.getColumn({
            databaseId: DATABASE_ID,
            tableId: collection.id,
            key: attribute.key,
          })
      );
    }

    console.log(`  Ready: ${collection.id}`);
  }
}

// =====================================================
// 5. CREATE OR REUSE INDEXES
// =====================================================

async function ensureIndex(
  tableId: string,
  index: SchemaIndex
): Promise<void> {
  let existingIndex: Record<string, unknown> | null = null;
  try {
    existingIndex = await tablesDB.getIndex({
      databaseId: DATABASE_ID,
      tableId,
      key: index.key,
    }) as unknown as Record<string, unknown>;
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  if (existingIndex) {
    const expectedType = convertIndexType(index.type);
    const actualType = existingIndex["type"];
    const actualColumns = existingIndex["columns"];
    const actualOrders = existingIndex["orders"];
    const expectedOrders = convertOrders(index.orders) ?? [];

    const sameArray = (a: unknown, b: unknown) =>
      Array.isArray(a) && Array.isArray(b) &&
      a.length === b.length && a.every((value, i) => value === b[i]);

    const mismatches: string[] = [];
    if (actualType !== expectedType) mismatches.push(`type expected ${expectedType}, found ${String(actualType)}`);
    if (!sameArray(actualColumns, index.attributes)) mismatches.push("indexed columns differ");
    if ((Array.isArray(actualOrders) ? actualOrders : []).join(",") !== expectedOrders.join(",")) {
      mismatches.push("sort orders differ");
    }
    if (mismatches.length) {
      throw new Error(
        `Schema mismatch for index ${tableId}.${index.key}: ${mismatches.join("; ")}. ` +
        "Appwrite index migrations must be performed explicitly; refusing to continue."
      );
    }
    console.log(`    = Index verified: ${index.key}`);
    return;
  }

  const orders = convertOrders(index.orders);

  try {
    await tablesDB.createIndex({
      databaseId: DATABASE_ID,
      tableId,
      key: index.key,
      type: convertIndexType(index.type),
      columns: index.attributes,

      ...(orders !== undefined
        ? { orders }
        : {}),
    });

    console.log(`    + Index created: ${index.key}`);
  } catch (error) {
    if (isConflict(error)) {
      console.log(
        `    = Index already exists: ${index.key}`
      );
      return;
    }

    throw new Error(
      `Failed creating index ${tableId}.${index.key}: ` +
      errorMessage(error)
    );
  }
}

async function setupIndexes(): Promise<void> {
  console.log(
    "\n[5/7] Creating or reusing indexes..."
  );

  for (const collection of COLLECTIONS) {
    console.log(`  Table: ${collection.id}`);

    for (const index of collection.indexes) {
      await ensureIndex(
        collection.id,
        index
      );
    }
  }
}

// =====================================================
// 6. WAIT FOR INDEXES
// =====================================================

async function waitForIndexes(): Promise<void> {
  console.log(
    "\n[6/7] Waiting for indexes..."
  );

  for (const collection of COLLECTIONS) {
    for (const index of collection.indexes) {
      await waitUntilAvailable(
        `${collection.id}.${index.key}`,
        () =>
          tablesDB.getIndex({
            databaseId: DATABASE_ID,
            tableId: collection.id,
            key: index.key,
          })
      );
    }
  }

  console.log(
    "All indexes are available."
  );
}

// =====================================================
// 7. DEFAULT SYSTEM SETTINGS
// =====================================================

async function setupDefaultSettings(): Promise<void> {
  console.log(
    "\n[7/7] Creating default settings..."
  );

  for (
    const [name, value] of Object.entries(
      DEFAULT_SETTINGS
    )
  ) {
    const rowId = settingDocId(name);

    try {
      await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: "system_settings",
        rowId,
        data: {
          settingName: name,
          settingValue: value,
          updatedAt: new Date().toISOString(),
        },
      });

      console.log(
        `  + Setting created: ${name}`
      );
    } catch (error) {
      if (isConflict(error)) {
        console.log(
          `  = Existing setting preserved: ${name}`
        );
        continue;
      }

      throw new Error(
        `Failed creating setting ${name}: ` +
        errorMessage(error)
      );
    }
  }
}

// =====================================================
// MAIN
// =====================================================

async function main(): Promise<void> {
  console.log(
    "\n========================================"
  );

  console.log("       STARLINK MTAANI");
  console.log("       APPWRITE TABLESDB SETUP");

  console.log(
    "========================================"
  );

  console.log(`Database: ${DATABASE_ID}`);
  console.log(`Tables: ${COLLECTIONS.length}`);

  await verifyDatabase();

  await setupTables();

  await setupColumns();

  await waitForColumns();

  await setupIndexes();

  await waitForIndexes();

  await setupDefaultSettings();

  console.log(
    "\n========================================"
  );

  console.log("       PROVISIONING COMPLETED");

  console.log(
    "========================================"
  );

  console.log(
    `Tables processed: ${COLLECTIONS.length}`
  );

  console.log(
    "Columns processed successfully."
  );

  console.log(
    "Indexes processed successfully."
  );

  console.log(
    "Default settings processed successfully."
  );

  console.log(
    "\nStarlink Mtaani database setup completed.\n"
  );
}

// =====================================================
// EXECUTION
// =====================================================

main().catch((error: unknown) => {
  console.error(
    "\n========================================"
  );

  console.error("       PROVISIONING FAILED");

  console.error(
    "========================================"
  );

  console.error(errorMessage(error));

  if (error instanceof Error && error.stack) {
    console.error(error.stack);
  }

  process.exitCode = 1;
});
