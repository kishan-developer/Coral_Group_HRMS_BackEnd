import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import csv from 'csv-parser';
import { Readable } from 'stream';
import { Attendance } from '../../models/attendance.model';
import { Employee } from '../../models/employee.model';
import { User } from '../../models/user.model';
import { AppError } from '../../middleware/error.middleware';

export const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isCsv =
      ['text/csv', 'application/vnd.ms-excel', 'application/csv', 'text/plain'].includes(file.mimetype) ||
      /\.csv$/i.test(file.originalname);
    if (isCsv) cb(null, true);
    else cb(new Error('Only CSV files are allowed'));
  },
});

type Row = Record<string, string>;

interface ImportError {
  row: number;
  identifier?: string;
  reason: string;
}

interface ImportResult {
  totalRows: number;
  imported: number;
  updated: number;
  skipped: number;
  errors: ImportError[];
}

const normalizeKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

const normalizeRow = (row: Row): Row => {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    out[normalizeKey(key)] = typeof value === 'string' ? value.trim() : (value as string);
  }
  return out;
};

const pick = (row: Row, ...aliases: string[]): string | undefined => {
  for (const alias of aliases) {
    const value = row[alias];
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
};

// Accepts YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY.
// Ambiguous d/m dates are read as DD/MM (attendance machines in this deployment export DD/MM/YYYY).
export const parseCsvDate = (raw: string): Date | null => {
  const value = raw.trim().split(/[ T]/)[0];
  if (!value) return null;

  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (iso) {
    const d = new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
    return isNaN(d.getTime()) ? null : d;
  }

  const parts = value.split(/[-/.]/).map(Number);
  if (parts.length === 3 && parts.every((n) => !isNaN(n)) && String(parts[2]).length === 4) {
    let [a, b, year] = parts;
    let day: number, month: number;
    if (a > 12) [day, month] = [a, b];
    else if (b > 12) [day, month] = [b, a];
    else [day, month] = [a, b];
    const d = new Date(Date.UTC(year, month - 1, day));
    if (!isNaN(d.getTime()) && d.getUTCDate() === day && d.getUTCMonth() === month - 1) return d;
  }
  return null;
};

// Accepts HH:MM, HH:MM:SS, optional AM/PM. Returns "HH:MM" 24h or null.
export const parseCsvTime = (raw: string): string | null => {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/.exec(raw.trim());
  if (!m) return null;
  let hours = +m[1];
  const minutes = +m[2];
  if (m[4]) {
    const pm = m[4].toLowerCase() === 'pm';
    if (hours === 12) hours = pm ? 12 : 0;
    else if (pm) hours += 12;
  }
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};

// Splits a combined datetime value into { date, time }
const parseDateTime = (raw: string): { date: Date; time: string } | null => {
  const date = parseCsvDate(raw);
  const time = parseCsvTime(raw);
  return date && time ? { date, time } : null;
};

const VALID_STATUSES = ['Present', 'Absent', 'Leave', 'Late', 'Half-Day'] as const;
type AttendanceStatus = (typeof VALID_STATUSES)[number];

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

const resolveEmployee = async (identifier: string) => {
  const user = await User.findOne({
    $or: [{ employeeId: identifier }, { employeeCode: identifier }],
  }).select('_id employeeId firstName lastName shiftId');
  if (user) return { userId: String(user._id), employeeId: user.employeeId, shiftId: user.shiftId };

  const employee = await Employee.findOne({ employeeId: identifier }).select('employeeId shiftId');
  if (employee) return { userId: employee.employeeId, employeeId: employee.employeeId, shiftId: employee.shiftId };

  return null;
};

const upsertAttendance = async (
  employee: { userId: string; employeeId: string; shiftId?: string },
  date: Date,
  data: {
    punchInTime?: string;
    punchOutTime?: string;
    status?: string;
    notes?: string;
    source: 'machine' | 'records';
  }
): Promise<'imported' | 'updated'> => {
  const { punchInTime, punchOutTime } = data;
  const totalHours =
    punchInTime && punchOutTime && toMinutes(punchOutTime) > toMinutes(punchInTime)
      ? Math.round(((toMinutes(punchOutTime) - toMinutes(punchInTime)) / 60) * 100) / 100
      : 0;

  const status: AttendanceStatus = VALID_STATUSES.includes(data.status as AttendanceStatus)
    ? (data.status as AttendanceStatus)
    : punchInTime
      ? 'Present'
      : 'Absent';

  const notes = data.notes
    ? data.notes
    : data.source === 'machine'
      ? 'Imported from attendance machine CSV'
      : 'Imported from CSV';

  const existing = await Attendance.findOne({ employeeId: employee.employeeId, date });
  if (existing) {
    existing.punchInTime = punchInTime ?? existing.punchInTime;
    existing.punchOutTime = punchOutTime ?? existing.punchOutTime;
    existing.totalHours = totalHours || existing.totalHours;
    existing.status = status;
    existing.notes = notes;
    await existing.save();
    return 'updated';
  }

  await Attendance.create({
    userId: employee.userId,
    employeeId: employee.employeeId,
    date,
    punchInTime,
    punchOutTime,
    totalHours,
    status,
    notes,
    shiftId: employee.shiftId,
  });
  return 'imported';
};

const parseCsvBuffer = (buffer: Buffer): Promise<Row[]> =>
  new Promise((resolve, reject) => {
    const rows: Row[] = [];
    Readable.from(buffer)
      .pipe(csv())
      .on('data', (row: Row) => rows.push(row))
      .on('end', () => resolve(rows))
      .on('error', reject);
  });

// Mode "records": employeeId, date, punchIn, punchOut, status, notes (one row per employee per day)
const importRecords = async (rows: Row[], result: ImportResult) => {
  for (let i = 0; i < rows.length; i++) {
    const row = normalizeRow(rows[i]);
    const rowNo = i + 2; // header is row 1
    try {
      const identifier = pick(row, 'employeeid', 'empid', 'employeecode', 'userid', 'code', 'id');
      if (!identifier) {
        result.errors.push({ row: rowNo, reason: 'Missing employee identifier' });
        result.skipped++;
        continue;
      }

      const dateRaw = pick(row, 'date', 'attendancedate', 'day');
      const date = dateRaw ? parseCsvDate(dateRaw) : null;
      if (!date) {
        result.errors.push({ row: rowNo, identifier, reason: `Invalid or missing date: "${dateRaw || ''}"` });
        result.skipped++;
        continue;
      }

      const punchInRaw = pick(row, 'punchin', 'intime', 'checkin', 'in', 'firstpunch');
      const punchOutRaw = pick(row, 'punchout', 'outtime', 'checkout', 'out', 'lastpunch');
      const punchInTime = punchInRaw ? (parseCsvTime(punchInRaw) ?? undefined) : undefined;
      const punchOutTime = punchOutRaw ? (parseCsvTime(punchOutRaw) ?? undefined) : undefined;
      if ((punchInRaw && !punchInTime) || (punchOutRaw && !punchOutTime)) {
        result.errors.push({ row: rowNo, identifier, reason: 'Unparseable punch time' });
        result.skipped++;
        continue;
      }

      const employee = await resolveEmployee(identifier);
      if (!employee) {
        result.errors.push({ row: rowNo, identifier, reason: 'No employee/user found with this ID' });
        result.skipped++;
        continue;
      }

      const status = pick(row, 'status', 'attendancestatus');
      const notes = pick(row, 'notes', 'note', 'remarks', 'remark');
      const outcome = await upsertAttendance(employee, date, {
        punchInTime,
        punchOutTime,
        status,
        notes,
        source: 'records',
      });
      result[outcome === 'imported' ? 'imported' : 'updated']++;
    } catch (err: any) {
      result.errors.push({ row: rowNo, reason: err.message || 'Unexpected error' });
      result.skipped++;
    }
  }
};

// Mode "machine": one row per punch — user id + timestamp (or date+time) + optional in/out direction
const importMachineLogs = async (rows: Row[], result: ImportResult) => {
  const groups = new Map<string, { identifier: string; date: Date; punches: { time: string; dir?: 'in' | 'out' }[] }>();

  for (let i = 0; i < rows.length; i++) {
    const row = normalizeRow(rows[i]);
    const rowNo = i + 2;
    const identifier = pick(row, 'userid', 'employeeid', 'empid', 'acno', 'enrollid', 'enrollmentid', 'code', 'id', 'no');
    if (!identifier) {
      result.errors.push({ row: rowNo, reason: 'Missing user/employee identifier' });
      result.skipped++;
      continue;
    }

    const combined = pick(row, 'datetime', 'timestamp', 'punchtime', 'logtime', 'datetimepunch');
    let date: Date | null = null;
    let time: string | null = null;
    if (combined) {
      const parsed = parseDateTime(combined);
      date = parsed?.date ?? null;
      time = parsed?.time ?? null;
    } else {
      const dateRaw = pick(row, 'date', 'logdate', 'punchdate');
      const timeRaw = pick(row, 'time', 'clocktime', 'punch');
      date = dateRaw ? parseCsvDate(dateRaw) : null;
      time = timeRaw ? parseCsvTime(timeRaw) : null;
    }

    if (!date || !time) {
      result.errors.push({ row: rowNo, identifier, reason: 'Invalid or missing date/time' });
      result.skipped++;
      continue;
    }

    const dirRaw = (pick(row, 'inout', 'direction', 'type', 'iostate', 'punchtype', 'state') || '').toLowerCase();
    const dir = /out/.test(dirRaw) ? ('out' as const) : /in|check/.test(dirRaw) ? ('in' as const) : undefined;

    const key = `${identifier}|${date.toISOString().slice(0, 10)}`;
    const group = groups.get(key) || { identifier, date, punches: [] };
    group.punches.push({ time, dir });
    groups.set(key, group);
  }

  for (const { identifier, date, punches } of groups.values()) {
    try {
      const employee = await resolveEmployee(identifier);
      if (!employee) {
        result.errors.push({ row: 0, identifier, reason: 'No employee/user found with this ID' });
        result.skipped++;
        continue;
      }

      punches.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
      const inPunches = punches.filter((p) => p.dir !== 'out');
      const outPunches = punches.filter((p) => p.dir !== 'in');
      const punchInTime = (inPunches[0] || punches[0]).time;
      const lastOut = outPunches[outPunches.length - 1];
      const punchOutTime =
        lastOut && toMinutes(lastOut.time) > toMinutes(punchInTime)
          ? lastOut.time
          : punches.length > 1
            ? punches[punches.length - 1].time
            : undefined;

      const outcome = await upsertAttendance(employee, date, {
        punchInTime,
        punchOutTime,
        source: 'machine',
      });
      result[outcome === 'imported' ? 'imported' : 'updated']++;
    } catch (err: any) {
      result.errors.push({ row: 0, identifier, reason: err.message || 'Unexpected error' });
      result.skipped++;
    }
  }
};

export const importAttendanceCsv = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    if (!req.file?.buffer) {
      throw new AppError('CSV file is required (field name: "file")', 400, 'FILE_REQUIRED');
    }

    const mode = ((req.body.mode || req.query.mode || 'records') as string).toLowerCase();
    if (!['records', 'machine'].includes(mode)) {
      throw new AppError('Invalid mode. Use "records" or "machine".', 400, 'INVALID_MODE');
    }

    const rows = await parseCsvBuffer(req.file.buffer);
    const result: ImportResult = { totalRows: rows.length, imported: 0, updated: 0, skipped: 0, errors: [] };

    if (rows.length === 0) {
      throw new AppError('CSV file is empty or has no data rows', 400, 'EMPTY_CSV');
    }

    if (mode === 'machine') await importMachineLogs(rows, result);
    else await importRecords(rows, result);

    return res.json({
      success: true,
      data: result,
      message: `Import complete: ${result.imported} created, ${result.updated} updated, ${result.skipped} skipped`,
    });
  } catch (error) {
    next(error);
  }
};

export const downloadImportTemplate = (req: Request, res: Response) => {
  const mode = ((req.query.mode || 'records') as string).toLowerCase();
  const content =
    mode === 'machine'
      ? 'User ID,Date,Time,InOut\n' +
        'CG-EMP-001,17/11/2026,09:12,in\n' +
        'CG-EMP-001,17/11/2026,13:05,out\n' +
        'CG-EMP-001,17/11/2026,13:40,in\n' +
        'CG-EMP-001,17/11/2026,18:15,out\n'
      : 'employeeId,date,punchIn,punchOut,status,notes\n' +
        'CG-EMP-001,2026-11-17,09:12,18:15,Present,\n' +
        'CG-EMP-002,2026-11-17,,,Absent,\n' +
        'CG-EMP-003,2026-11-17,09:45,13:30,Half-Day,Left early for personal work\n';

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-import-${mode}-template.csv"`);
  res.send(content);
};
