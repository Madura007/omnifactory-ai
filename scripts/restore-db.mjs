#!/usr/bin/env node
/**
 * OmniFactory AI — Verified Atomic SQLite Restore Script
 * Uses ONLY Node.js built-ins: node:sqlite, node:crypto, node:fs, node:path.
 *
 * Usage:
 *   node scripts/restore-db.mjs --backup <file> --target <path> [--key <hex-or-passphrase>] [--manifest <path>]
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

function decryptFileAes256Gcm(srcPath, destPath, rawKey) {
  const envelope = fs.readFileSync(srcPath);
  const headerLen = ENC_MAGIC.length + 16 + 12 + 16;
  if (envelope.length < headerLen || !envelope.subarray(0, 8).equals(ENC_MAGIC)) {
    throw new Error('Invalid encrypted backup envelope header.');
  }
  const salt = envelope.subarray(8, 24);
  const iv = envelope.subarray(24, 36);
  const authTag = envelope.subarray(36, 52);
  const ciphertext = envelope.subarray(52);
  const key = deriveKey(rawKey, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.writeFileSync(destPath, plaintext);
}

function quoteIdent(ident) {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

function verifySqliteDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const integrityValue = integrity ? Object.values(integrity)[0] : 'unknown';
    if (integrityValue !== 'ok') {
      throw new Error(`PRAGMA integrity_check failed: ${integrityValue}`);
    }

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
    return { integrityCheck: integrityValue, tableRowCounts: counts };
  } finally {
    db.close();
  }
}

function compareCounts(expected, actual) {
  const mismatches = [];
  const allTables = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const table of [...allTables].sort()) {
    const exp = expected[table];
    const act = actual[table];
    if (exp !== act) {
      mismatches.push({ table, expected: exp ?? null, actual: act ?? null });
    }
  }
  return mismatches;
}

function defaultManifestPath(backupPath) {
  const stripped = backupPath.endsWith('.db.enc')
    ? backupPath.slice(0, -'.db.enc'.length)
    : backupPath.endsWith('.db')
      ? backupPath.slice(0, -'.db'.length)
      : backupPath;
  return `${stripped}.manifest.json`;
}

function cleanupWalSidecars(targetPath) {
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${targetPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }
}

function main() {
  const args = parseArgs(process.argv);
  if (typeof args.backup !== 'string' || typeof args.target !== 'string') {
    throw new Error(
      'Usage: node scripts/restore-db.mjs --backup <file> --target <path> [--key <key>] [--manifest <path>]',
    );
  }

  const backupPath = path.resolve(args.backup);
  const targetPath = path.resolve(args.target);
  const manifestPath =
    typeof args.manifest === 'string' ? path.resolve(args.manifest) : defaultManifestPath(backupPath);
  const encryptionKey =
    typeof args.key === 'string' && args.key.length > 0
      ? args.key
      : (process.env.BACKUP_ENCRYPTION_KEY || '');

  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }

  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : null;

  const backupDigest = sha256File(backupPath);
  if (manifest?.backupSha256 && manifest.backupSha256 !== backupDigest.sha256) {
    throw new Error(
      `Backup SHA-256 mismatch: expected ${manifest.backupSha256}, got ${backupDigest.sha256}`,
    );
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.restore-${process.pid}-${Date.now()}.tmp`;

  try {
    const header = fs.readFileSync(backupPath).subarray(0, 8);
    const isEncrypted = backupPath.endsWith('.enc') || header.equals(ENC_MAGIC);

    if (isEncrypted) {
      if (!encryptionKey) {
        throw new Error('Backup is encrypted; provide --key or BACKUP_ENCRYPTION_KEY.');
      }
      decryptFileAes256Gcm(backupPath, tempPath, encryptionKey);
    } else {
      fs.copyFileSync(backupPath, tempPath);
    }

    const restoredDigest = sha256File(tempPath);
    if (manifest?.plaintextSha256 && manifest.plaintextSha256 !== restoredDigest.sha256) {
      throw new Error(
        `Plaintext SHA-256 mismatch: expected ${manifest.plaintextSha256}, got ${restoredDigest.sha256}`,
      );
    }

    const verification = verifySqliteDatabase(tempPath);

    let rowMismatches = [];
    if (manifest?.tableRowCounts) {
      rowMismatches = compareCounts(manifest.tableRowCounts, verification.tableRowCounts);
      if (rowMismatches.length > 0) {
        throw new Error(`Row count mismatch against manifest: ${JSON.stringify(rowMismatches)}`);
      }
    }

    // Atomic replacement of target database (remove stale WAL/SHM sidecars first)
    cleanupWalSidecars(targetPath);
    fs.renameSync(tempPath, targetPath);

    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          backupFile: backupPath,
          manifestUsed: Boolean(manifest),
          targetDb: targetPath,
          decrypted: isEncrypted,
          integrityCheck: verification.integrityCheck,
          plaintextSha256: restoredDigest.sha256,
          tableCount: Object.keys(verification.tableRowCounts).length,
          totalRows: Object.values(verification.tableRowCounts).reduce((sum, n) => sum + n, 0),
          rowMismatches,
        },
        null,
        2,
      )}\n`,
    );
  } catch (error) {
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
    throw error;
  }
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
