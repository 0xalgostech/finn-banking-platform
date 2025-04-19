import { DatabaseSync } from "node:sqlite";

export function createDatabase(filePath: string = ":memory:"): DatabaseSync {
  const db = new DatabaseSync(filePath);

  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS features (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      max_transaction_limit_cents INTEGER,
      version INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      account_id TEXT PRIMARY KEY,
      account_number TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      currency TEXT NOT NULL,
      balance_cents INTEGER NOT NULL,
      card_status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflows (
      workflow_id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      request_fingerprint TEXT NOT NULL,
      intent TEXT NOT NULL,
      account_id TEXT NOT NULL,
      destination_account_id TEXT,
      amount_cents INTEGER,
      state TEXT NOT NULL,
      assistant_reply TEXT NOT NULL,
      failure_reason TEXT,
      correlation_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflow_transitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id) ON DELETE CASCADE,
      from_state TEXT,
      to_state TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      note TEXT NOT NULL
    );
  `);

  seedInitialData(db);
  return db;
}

function seedInitialData(db: DatabaseSync): void {
  const now = new Date().toISOString();

  const featureCount = db.prepare("SELECT COUNT(*) as count FROM features").get() as {
    count: number;
  };
  if (featureCount.count === 0) {
    const insertFeature = db.prepare(`
      INSERT INTO features (key, name, description, enabled, max_transaction_limit_cents, version, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertFeature.run(
      "instant_transfers",
      "Instant Transfers",
      "Allow conversational fund transfers between verified accounts with real-time settlement.",
      1,
      250000,
      1,
      now,
      "system"
    );
    insertFeature.run(
      "card_freeze_controls",
      "Card Freeze Controls",
      "Allow customers to freeze or unfreeze debit cards through the conversational assistant.",
      1,
      null,
      1,
      now,
      "system"
    );
    insertFeature.run(
      "conversational_balance_summary",
      "Conversational Balance Summary",
      "Enable real-time balance lookup via natural language banking intents.",
      1,
      null,
      1,
      now,
      "system"
    );
    insertFeature.run(
      "high_value_transfer_guard",
      "High-Value Transfer Guard",
      "Enforce strict transaction ceiling defined on instant_transfers to prevent unauthorized large transfers.",
      1,
      100000,
      1,
      now,
      "system"
    );
  }

  const accountCount = db.prepare("SELECT COUNT(*) as count FROM accounts").get() as {
    count: number;
  };
  if (accountCount.count === 0) {
    const insertAccount = db.prepare(`
      INSERT INTO accounts (account_id, account_number, owner_name, currency, balance_cents, card_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    insertAccount.run(
      "acct_checking_01",
      "4532889011224819",
      "Maya Lin",
      "USD",
      542000,
      "ACTIVE",
      now
    );
    insertAccount.run(
      "acct_savings_02",
      "4532889011229044",
      "Maya Lin",
      "USD",
      1285000,
      "ACTIVE",
      now
    );
    insertAccount.run(
      "acct_partner_03",
      "4532889011223310",
      "Jordan Patel",
      "USD",
      195000,
      "ACTIVE",
      now
    );
  }
}
