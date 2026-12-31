import {
  SYSTEM_CODES,
  SYSTEM_MAP,
  type ImportBatch,
  type ImportValidationError,
  type SystemCode,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { AppError } from '../middleware/errorHandler.js';

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseImportInput(
  format: 'json' | 'csv',
  rawContent: string | Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  if (Array.isArray(rawContent)) {
    return rawContent;
  }
  if (format === 'json') {
    const parsed = JSON.parse(rawContent) as unknown;
    if (!Array.isArray(parsed)) {
      throw new AppError(400, 'INVALID_IMPORT_DATA', 'JSON 导入内容必须为对象数组。');
    }
    return parsed.map((item) =>
      item && typeof item === 'object' ? (item as Record<string, unknown>) : {},
    );
  }

  const lines = rawContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new AppError(400, 'INVALID_IMPORT_DATA', 'CSV 导入至少需要表头行和一行数据。');
  }
  const headers = parseCsvLine(lines[0]);
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseCsvLine(lines[i]);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = values[idx] ?? '';
    });
    rows.push(obj);
  }
  return rows;
}

const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'critical']);

export function stageImport(
  db: AppDatabase,
  input: {
    tenantId?: string;
    entityType?: string;
    systemCode: SystemCode;
    fileName?: string;
    format?: 'json' | 'csv';
    rows?: Array<Record<string, unknown>>;
    content?: string;
    createdBy: string;
  },
): ImportBatch {
  if (!(SYSTEM_CODES as string[]).includes(input.systemCode)) {
    throw new AppError(400, 'INVALID_SYSTEM_CODE', `未知系统代码: ${String(input.systemCode)}`);
  }

  const rows = input.rows
    ? input.rows
    : parseImportInput(input.format ?? 'csv', input.content ?? '');

  if (rows.length === 0) {
    throw new AppError(400, 'EMPTY_IMPORT', '导入数据为空。');
  }
  if (rows.length > 5000) {
    throw new AppError(400, 'IMPORT_TOO_LARGE', '单批次最多支持导入 5000 行。');
  }

  const tenantId = input.tenantId ?? 'default';
  const allErrors: ImportValidationError[] = [];
  const seenRecordNos = new Set<string>();
  const validatedRows: Array<{
    rowNumber: number;
    rawJson: string;
    normalizedJson?: string;
    isValid: boolean;
    errors: ImportValidationError[];
  }> = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const rowNumber = idx + 1;
    const raw = rows[idx];
    const rowErrors: ImportValidationError[] = [];

    const recordNo = String(raw.recordNo ?? raw.record_no ?? '').trim();
    const title = String(raw.title ?? '').trim();
    const owner = String(raw.owner ?? '导入专员').trim();
    const status = String(
      raw.status ?? SYSTEM_MAP[input.systemCode].workflowSteps[0] ?? '已创建',
    ).trim();
    const priorityRaw = String(raw.priority ?? 'normal').trim().toLowerCase();
    const quantityRaw = raw.quantity;
    const hasQuantity =
      quantityRaw !== undefined && quantityRaw !== null && String(quantityRaw).trim() !== '';
    const quantity = hasQuantity ? Number(quantityRaw) : undefined;

    if (!recordNo) {
      rowErrors.push({ row: rowNumber, field: 'recordNo', code: 'REQUIRED', message: '单据号 recordNo 不能为空。' });
    } else if (seenRecordNos.has(recordNo)) {
      rowErrors.push({
        row: rowNumber,
        field: 'recordNo',
        code: 'DUPLICATE_IN_BATCH',
        message: `批次内存在重复单据号 "${recordNo}"。`,
      });
    } else if (db.getRecordByNo(input.systemCode, recordNo, tenantId)) {
      rowErrors.push({
        row: rowNumber,
        field: 'recordNo',
        code: 'ALREADY_EXISTS',
        message: `${input.systemCode} 中已存在单据号 "${recordNo}"。`,
      });
    }
    if (recordNo) seenRecordNos.add(recordNo);

    if (!title) {
      rowErrors.push({ row: rowNumber, field: 'title', code: 'REQUIRED', message: '标题 title 不能为空。' });
    }

    if (!VALID_PRIORITIES.has(priorityRaw)) {
      rowErrors.push({
        row: rowNumber,
        field: 'priority',
        code: 'INVALID_ENUM',
        message: `priority "${priorityRaw}" 无效，必须为 low/normal/high/critical。`,
      });
    }

    if (hasQuantity && (!Number.isFinite(quantity) || (quantity ?? 0) < 0)) {
      rowErrors.push({
        row: rowNumber,
        field: 'quantity',
        code: 'INVALID_NUMBER',
        message: `数量 "${String(quantityRaw)}" 必须为非负数字。`,
      });
    }

    let payload: Record<string, unknown> = {};
    if (raw.payload && typeof raw.payload === 'object') {
      payload = raw.payload as Record<string, unknown>;
    } else if (typeof raw.payload === 'string' && raw.payload.trim()) {
      try {
        payload = JSON.parse(raw.payload) as Record<string, unknown>;
      } catch {
        rowErrors.push({
          row: rowNumber,
          field: 'payload',
          code: 'INVALID_JSON',
          message: 'payload 字段不是合法 JSON。',
        });
      }
    }

    const isValid = rowErrors.length === 0;
    allErrors.push(...rowErrors);
    validatedRows.push({
      rowNumber,
      rawJson: JSON.stringify(raw),
      normalizedJson: isValid
        ? JSON.stringify({
            systemCode: input.systemCode,
            recordNo,
            title,
            status,
            stepIndex: Number.isFinite(Number(raw.stepIndex))
              ? Math.max(0, Math.min(4, Number(raw.stepIndex)))
              : 0,
            priority: priorityRaw,
            owner: owner || '导入专员',
            dueDate: raw.dueDate ? String(raw.dueDate).trim() : undefined,
            version: raw.version ? String(raw.version).trim() : undefined,
            batchNo: raw.batchNo ? String(raw.batchNo).trim() : undefined,
            quantity,
            unit: raw.unit ? String(raw.unit).trim() : undefined,
            payload,
          })
        : undefined,
      isValid,
      errors: rowErrors,
    });
  }

  return db.withTransaction(() => {
    const validRows = validatedRows.filter((r) => r.isValid).length;
    const errorRows = validatedRows.length - validRows;
    const batch = db.createImportBatch({
      tenantId,
      entityType: input.entityType ?? 'system_record',
      systemCode: input.systemCode,
      fileName: input.fileName,
      totalRows: validatedRows.length,
      validRows,
      errorRows,
      errors: allErrors,
      createdBy: input.createdBy,
    });
    for (const r of validatedRows) {
      db.addImportBatchRow({ batchId: batch.id, ...r });
    }
    if (errorRows === 0) {
      return db.updateImportBatch(batch.id, { status: 'VALIDATED' })!;
    }
    return batch;
  });
}

export function commitImport(
  db: AppDatabase,
  batchId: string,
  committedBy: string,
  tenantId = 'default',
): { batch: ImportBatch; committedCount: number; recordIds: string[] } {
  return db.withTransaction(() => {
    const batch = db.getImportBatch(batchId, tenantId);
    if (!batch) {
      throw new AppError(404, 'IMPORT_BATCH_NOT_FOUND', `未找到导入批次: ${batchId}`);
    }
    if (batch.status === 'COMMITTED') {
      return {
        batch: {
          id: batch.id,
          tenantId: batch.tenantId,
          entityType: batch.entityType,
          systemCode: batch.systemCode,
          fileName: batch.fileName,
          status: batch.status,
          totalRows: batch.totalRows,
          validRows: batch.validRows,
          errorRows: batch.errorRows,
          errors: batch.errors,
          createdBy: batch.createdBy,
          committedBy: batch.committedBy,
          rolledBackBy: batch.rolledBackBy,
          createdAt: batch.createdAt,
          updatedAt: batch.updatedAt,
        },
        committedCount: batch.committedIds.length,
        recordIds: batch.committedIds,
      };
    }
    if (batch.status === 'ROLLED_BACK') {
      throw new AppError(409, 'IMPORT_ALREADY_ROLLED_BACK', '该导入批次已回滚，无法再次提交。');
    }
    if (batch.errorRows > 0) {
      throw new AppError(
        422,
        'IMPORT_HAS_ERRORS',
        `导入批次存在 ${batch.errorRows} 行校验错误，禁止提交。请修正后重新暂存。`,
        { errors: batch.errors },
      );
    }

    const stagedRows = db.listImportBatchRows(batchId);
    const recordIds: string[] = [];
    for (const row of stagedRows) {
      if (!row.isValid || !row.normalizedJson) continue;
      const data = JSON.parse(row.normalizedJson) as {
        systemCode: SystemCode;
        recordNo: string;
        title: string;
        status: string;
        stepIndex: number;
        priority: 'low' | 'normal' | 'high' | 'critical';
        owner: string;
        dueDate?: string;
        version?: string;
        batchNo?: string;
        quantity?: number;
        unit?: string;
        payload: Record<string, unknown>;
      };
      const created = db.createRecord({
        tenantId,
        ...data,
        isDemo: false,
      });
      recordIds.push(created.id);
    }

    const updated = db.updateImportBatch(batchId, {
      status: 'COMMITTED',
      committedIds: recordIds,
      committedBy,
    })!;
    return { batch: updated, committedCount: recordIds.length, recordIds };
  });
}

export function rollbackImport(
  db: AppDatabase,
  batchId: string,
  rolledBackBy: string,
  tenantId = 'default',
): { batch: ImportBatch; removedCount: number } {
  return db.withTransaction(() => {
    const batch = db.getImportBatch(batchId, tenantId);
    if (!batch) {
      throw new AppError(404, 'IMPORT_BATCH_NOT_FOUND', `未找到导入批次: ${batchId}`);
    }
    if (batch.status === 'ROLLED_BACK') {
      const { committedIds: _c, ...pub } = batch;
      return { batch: pub, removedCount: 0 };
    }

    let removedCount = 0;
    for (const id of batch.committedIds) {
      if (db.hardDeleteRecord(id)) {
        removedCount += 1;
      }
    }

    const updated = db.updateImportBatch(batchId, {
      status: 'ROLLED_BACK',
      rolledBackBy,
      committedIds: [],
    })!;
    return { batch: updated, removedCount };
  });
}
