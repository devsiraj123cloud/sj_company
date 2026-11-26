import * as XLSX from 'xlsx';
import axios from 'axios';
import prisma from '../config/database';

const PRODUCTION_MODE = process.env.PRODUCTION_MODE === 'true';
const MS_GRAPH_TENANT_ID = process.env.MS_GRAPH_TENANT_ID || '';
const MS_GRAPH_CLIENT_ID = process.env.MS_GRAPH_CLIENT_ID || '';
const MS_GRAPH_CLIENT_SECRET = process.env.MS_GRAPH_CLIENT_SECRET || '';
const MS_GRAPH_DRIVE_ITEM_ID = process.env.MS_GRAPH_DRIVE_ITEM_ID || '';
const MS_GRAPH_SITE_ID = process.env.MS_GRAPH_SITE_ID || '';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GpsRow {
  vehicleRegistration: string;
  date: string;
  startKm: number | null;
  endKm: number | null;
  distanceKm: number | null;
  rawData: Record<string, any>;
}

export interface HeaderMapping {
  vehicleRegistration?: number;
  date?: number;
  startKm?: number;
  endKm?: number;
  distanceKm?: number;
  driverName?: number;
  mobileNumber?: number;
  whatsappNumber?: number;
  driverId?: number;
  status?: number;
}

export interface DriverImportRow {
  name: string;
  mobileNumber: string;
  whatsappNumber?: string;
  driverId?: string;
  status?: 'ACTIVE' | 'INACTIVE';
  notes?: string;
}

export interface DriverImportResult {
  total: number;
  valid: DriverImportRow[];
  invalid: { row: number; data: any; errors: string[] }[];
}

export interface SyncResult {
  success: boolean;
  reportId: string;
  driveItemId?: string;
  rowsAppended?: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Microsoft Graph helpers
// ---------------------------------------------------------------------------

let graphTokenCache: { token: string; expiresAt: number } | null = null;

async function getGraphAccessToken(): Promise<string> {
  if (graphTokenCache && graphTokenCache.expiresAt > Date.now() + 60_000) {
    return graphTokenCache.token;
  }

  const tokenUrl = `https://login.microsoftonline.com/${MS_GRAPH_TENANT_ID}/oauth2/v2.0/token`;
  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: MS_GRAPH_CLIENT_ID,
    client_secret: MS_GRAPH_CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default',
  });

  const res = await axios.post(tokenUrl, params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });

  graphTokenCache = {
    token: res.data.access_token,
    expiresAt: Date.now() + res.data.expires_in * 1000,
  };

  return graphTokenCache.token;
}

// ---------------------------------------------------------------------------
// Auto-detect column headers
// ---------------------------------------------------------------------------

const HEADER_KEYWORDS: Record<keyof HeaderMapping, string[]> = {
  vehicleRegistration: ['vehicle', 'registration', 'reg', 'plate', 'number', 'vehicle no', 'veh'],
  date: ['date', 'report date', 'duty date', 'day'],
  startKm: ['start km', 'starting km', 'start odometer', 'opening km', 'start mileage', 'from km'],
  endKm: ['end km', 'ending km', 'end odometer', 'closing km', 'end mileage', 'to km'],
  distanceKm: ['distance', 'km run', 'total km', 'dist', 'mileage'],
  driverName: ['driver', 'driver name', 'name'],
  mobileNumber: ['mobile', 'phone', 'contact', 'mobile no', 'phone no'],
  whatsappNumber: ['whatsapp', 'wa number', 'whatsapp no'],
  driverId: ['driver id', 'driver_id', 'emp id', 'employee id'],
  status: ['status', 'active', 'inactive'],
};

/**
 * Scans the first row of a worksheet and maps column indices to known field names.
 */
export function detectHeaders(worksheet: XLSX.WorkSheet): HeaderMapping {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1:Z1');
  const mapping: HeaderMapping = {};

  for (let col = range.s.c; col <= range.e.c; col++) {
    const cellAddress = XLSX.utils.encode_cell({ r: range.s.r, c: col });
    const cell = worksheet[cellAddress];
    if (!cell) continue;

    const headerVal = String(cell.v).toLowerCase().trim();

    for (const [field, keywords] of Object.entries(HEADER_KEYWORDS)) {
      if (keywords.some((kw) => headerVal.includes(kw))) {
        (mapping as any)[field] = col;
        break;
      }
    }
  }

  return mapping;
}

// ---------------------------------------------------------------------------
// Parse GPS Excel / CSV
// ---------------------------------------------------------------------------

function normalizeVehicleNumberLocal(raw: string): string {
  return String(raw).replace(/\s+/g, '').toUpperCase().trim();
}

function parseDateValue(val: any): string {
  if (!val) return '';
  if (typeof val === 'number') {
    // Excel serial date
    const d = XLSX.SSF.parse_date_code(val);
    if (d) {
      const month = String(d.m).padStart(2, '0');
      const day = String(d.d).padStart(2, '0');
      return `${d.y}-${month}-${day}`;
    }
  }
  const str = String(val).trim();
  const d = new Date(str);
  if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
  return str;
}

function safeNumber(val: any): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = parseFloat(String(val).replace(/,/g, ''));
  return isNaN(n) ? null : n;
}

/**
 * Parses a CSV or XLSX buffer and returns normalized GPS records.
 */
export async function parseGpsExcel(fileBuffer: Buffer): Promise<GpsRow[]> {
  const workbook = XLSX.read(fileBuffer, { type: 'buffer', cellDates: false });
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];

  const headers = detectHeaders(worksheet);
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
  const rows: GpsRow[] = [];

  for (let rowIdx = range.s.r + 1; rowIdx <= range.e.r; rowIdx++) {
    const rawData: Record<string, any> = {};

    // Collect all columns as raw data
    for (let col = range.s.c; col <= range.e.c; col++) {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c: col });
      const cell = worksheet[addr];
      rawData[col] = cell ? cell.v : null;
    }

    const getCell = (col: number | undefined): any =>
      col !== undefined ? rawData[col] : undefined;

    const vehicleRaw = getCell(headers.vehicleRegistration);
    if (!vehicleRaw) continue; // skip empty rows

    rows.push({
      vehicleRegistration: normalizeVehicleNumberLocal(vehicleRaw),
      date: parseDateValue(getCell(headers.date)),
      startKm: safeNumber(getCell(headers.startKm)),
      endKm: safeNumber(getCell(headers.endKm)),
      distanceKm: safeNumber(getCell(headers.distanceKm)),
      rawData,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Import drivers from Excel
// ---------------------------------------------------------------------------

/**
 * Parses an XLSX file and extracts driver rows ready for DB insertion.
 */
export async function importDriversFromExcel(fileBuffer: Buffer): Promise<DriverImportResult> {
  const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];

  const headers = detectHeaders(worksheet);
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');

  const result: DriverImportResult = { total: 0, valid: [], invalid: [] };

  for (let rowIdx = range.s.r + 1; rowIdx <= range.e.r; rowIdx++) {
    result.total++;
    const errors: string[] = [];
    const rawData: Record<string, any> = {};

    for (let col = range.s.c; col <= range.e.c; col++) {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c: col });
      const cell = worksheet[addr];
      rawData[col] = cell ? cell.v : null;
    }

    const getCell = (col: number | undefined): any =>
      col !== undefined ? String(rawData[col] ?? '').trim() : '';

    const name = getCell(headers.driverName);
    const mobileNumber = getCell(headers.mobileNumber);
    const whatsappNumber = getCell(headers.whatsappNumber) || mobileNumber;
    const driverId = getCell(headers.driverId);
    const statusRaw = getCell(headers.status).toUpperCase();
    const status: 'ACTIVE' | 'INACTIVE' =
      statusRaw === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';

    if (!name) errors.push('Missing driver name');
    if (!mobileNumber) errors.push('Missing mobile number');
    if (mobileNumber && !/^\+?\d{7,15}$/.test(mobileNumber.replace(/\s/g, ''))) {
      errors.push(`Invalid mobile number: ${mobileNumber}`);
    }

    if (errors.length > 0) {
      result.invalid.push({ row: rowIdx + 1, data: rawData, errors });
    } else {
      result.valid.push({
        name,
        mobileNumber,
        whatsappNumber,
        driverId: driverId || undefined,
        status,
      });
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Sync report to Excel (Microsoft Graph / OneDrive)
// ---------------------------------------------------------------------------

/**
 * Syncs a DailyReport to the designated OneDrive Excel workbook.
 * In MOCK mode only logs.
 * Never overwrites rows — only appends.
 */
export async function syncReportToExcel(reportId: string): Promise<SyncResult> {
  if (!PRODUCTION_MODE) {
    console.log(`MOCK: syncReportToExcel skipped for report ${reportId}`);

    // Log the sync attempt in DB
    await prisma.excelSyncLog.create({
      data: {
        reportId,
        operation: 'APPEND',
        status: 'SUCCESS',
        syncedAt: new Date(),
      },
    });

    return { success: true, reportId, rowsAppended: 0 };
  }

  const report = await prisma.dailyReport.findUnique({
    where: { id: reportId },
    include: { driver: true, vehicle: true },
  });

  if (!report) {
    return { success: false, reportId, error: 'Report not found' };
  }

  try {
    const token = await getGraphAccessToken();

    // Build the row data
    const rowValues = [
      [
        report.id,
        report.driver.name,
        report.driver.driverId,
        report.vehicle.registrationNumber,
        report.reportDate.toISOString().split('T')[0],
        report.startingKm,
        report.endingKm,
        report.distanceKm,
        report.startingTime,
        report.endingTime,
        report.dutyHours,
        report.status,
        report.aiConfidence,
        report.requiresReview ? 'YES' : 'NO',
        new Date().toISOString(),
      ],
    ];

    // Append to sheet using Graph API
    const appendUrl = `https://graph.microsoft.com/v1.0/sites/${MS_GRAPH_SITE_ID}/drive/items/${MS_GRAPH_DRIVE_ITEM_ID}/workbook/worksheets/Reports/tables/ReportsTable/rows/add`;

    const response = await axios.post(
      appendUrl,
      { values: rowValues },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      },
    );

    await prisma.excelSyncLog.create({
      data: {
        reportId,
        operation: 'APPEND',
        status: 'SUCCESS',
        syncedAt: new Date(),
      },
    });

    console.log(`syncReportToExcel: report ${reportId} appended to OneDrive`);
    return {
      success: true,
      reportId,
      driveItemId: MS_GRAPH_DRIVE_ITEM_ID,
      rowsAppended: 1,
    };
  } catch (err: any) {
    console.error('syncReportToExcel error:', err.message);

    await prisma.excelSyncLog.create({
      data: {
        reportId,
        operation: 'APPEND',
        status: 'FAILED',
        errorMessage: err.message,
      },
    });

    return { success: false, reportId, error: err.message };
  }
}
