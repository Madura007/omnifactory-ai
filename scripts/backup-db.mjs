#!/usr/bin/env node
/**
 * OmniFactory AI — Online Consistent SQLite Backup Script
 * Uses ONLY Node.js built-ins: node:sqlite, node:crypto, node:fs, node:path.
 *
 * Usage:
 *   node scripts/backup-db.mjs --db <path> --out <dir> [--key <hex-or-passphrase>] [--retain-days 7]
 */
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ENC_MAGIC = Buffer.from('OMNIENC1', 'ascii');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return { sha256: hash.digest('hex'), sizeBytes: data.length };
}

function deriveKey(rawKey, salt) {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  return crypto.scryptSync(rawKey, salt, 32);
}

function encryptFileAes256Gcm(srcPath, destPath, rawKey) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(rawKey, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = fs.readFileSync(srcPath);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = Buffer.concat([ENC_MAGIC, salt, iv, authTag, ciphertext]);
  fs.writeFileSync(destPath, envelope);
}

function formatTimestamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

function quoteIdent(ident) {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

function collectTableRowCounts(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    const counts = {};
    for (const row of tables) {
      const tableName = row.name;
      const result = db.prepare(`SELECT COUNT(*) AS cnt FROM ${quoteIdent(tableName)}`).get();
      counts[tableName] = Number(result.cnt);
    }
    return counts;
  } finally {
    db.close();
  }
}

function pruneOldBackups(outDir, retainDays) {
  if (!Number.isFinite(retainDays) || retainDays <= 0) return [];
  const cutoffMs = Date.now() - retainDays * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const entry of fs.readdirSync(outDir)) {
    if (!entry.startsWith('omnifactory-')) continue;
    if (!/\.(db|db\.enc|manifest\.json)$/.test(entry)) continue;
    const fullPath = path.join(outDir, entry);
    const stat = fs.statSync(fullPath);
    if (stat.isFile() && stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(fullPath);
      removed.push(entry);
    }
  }
  return removed;
}

function main() {
  const args = parseArgs(process.argv);
  const dbPath = path.resolve(String(args.db || process.env.DB_PATH || './packages/server/data/omnifactory.db'));
  const outDir = path.resolve(String(args.out || process.env.BACKUP_DIR || './backups'));
  const encryptionKey = typeof args.key === 'string' && args.key.length > 0
    ? args.key
    : (process.env.BACKUP_ENCRYPTION_KEY || '');
  const retainDays = Number(args['retain-days'] ?? process.env.BACKUP_RETENTION_DAYS ?? 7);

  if (!fs.existsSync(dbPath)) {
    throw new Error(`Source database not found: ${dbPath}`);
  }
  if (!Number.isFinite(retainDays) || retainDays < 0) {
    throw new Error(`Invalid --retain-days value: ${args['retain-days']}`);
  }

  fs.mkdirSync(outDir, { recursive: true });

  const now = new Date();
  const baseName = `omnifactory-${formatTimestamp(now)}`;
  const snapshotPath = path.join(outDir, `${baseName}.db`);
  const escapedSnapshot = snapshotPath.replace(/'/g, "''");

  if (fs.existsSync(snapshotPath)) {
    fs.unlinkSync(snapshotPath);
  }

  // Online consistent snapshot via SQLite VACUUM INTO (never raw cp on WAL DBs)
  const srcDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    srcDb.exec(`VACUUM INTO '${escapedSnapshot}'`);
  } finally {
    srcDb.close();
  }

  const tableRowCounts = collectTableRowCounts(snapshotPath);
  const plainDigest = sha256File(snapshotPath);

  let finalBackupPath = snapshotPath;
  let encrypted = false;
  let encryptedDigest = null;

  if (encryptionKey) {
    const encPath = `${snapshotPath}.enc`;
    encryptFileAes256Gcm(snapshotPath, encPath, encryptionKey);
    fs.unlinkSync(snapshotPath); // Never leave plaintext copy alongside encrypted backup
    finalBackupPath = encPath;
    encrypted = true;
    encryptedDigest = sha256File(encPath);
  }

  const manifestPath = path.join(outDir, `${baseName}.manifest.json`);
  const manifest = {
    version: 1,
    createdAt: now.toISOString(),
    sourceDb: path.basename(dbPath),
    backupFile: path.basename(finalBackupPath),
    encrypted,
    encryptionAlgorithm: encrypted ? 'AES-256-GCM' : null,
    plaintextSha256: plainDigest.sha256,
    plaintextSizeBytes: plainDigest.sizeBytes,
    backupSha256: encrypted ? encryptedDigest.sha256 : plainDigest.sha256,
    backupSizeBytes: encrypted ? encryptedDigest.sizeBytes : plainDigest.sizeBytes,
    tableCount: Object.keys(tableRowCounts).length,
    totalRows: Object.values(tableRowCounts).reduce((sum, n) => sum + n, 0),
    tableRowCounts,
  };

  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const prunedFiles = pruneOldBackups(outDir, retainDays);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        backupFile: finalBackupPath,
        manifestFile: manifestPath,
        encrypted,
        sha256: manifest.backupSha256,
        plaintextSha256: manifest.plaintextSha256,
        tableCount: manifest.tableCount,
        totalRows: manifest.totalRows,
        prunedCount: prunedFiles.length,
        prunedFiles,
      },
      null,
      2,
    )}\n`,
  );
}

try {
  main();
} catch (error) {
  process.stderr.write(
    `${JSON.stringify(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      null,
      2,
    )}\n`,
  );
  process.exit(1);
}
