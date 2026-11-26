import * as xlsx from 'xlsx';
import prisma from '../config/database';
import logger from '../config/logger';

export interface GpsRow {
  vehicleRegistration: string;
  date: string;
  startKm: number | null;
  endKm: number | null;
  distanceKm: number | null;
  rawData: Record<string, any>;
}

export interface ComparisonResult {
  vehicleRegistration: string;
  date: string;
  reportDistanceKm: number | null;
  gpsDistanceKm: number | null;
  differenceKm: number | null;
  differencePercent: number | null;
  isSuspicious: boolean;
  status: 'MATCH' | 'DISCREPANCY' | 'MISSING_REPORT' | 'MISSING_GPS';
  driverName?: string | null;
}

export class GpsService {
  /**
   * Normalizes vehicle registration strings: "KL 05 AB 1234" -> "KL05AB1234"
   */
  public normalizeVehicleNumber(raw: string): string {
    if (!raw) return '';
    return raw.replace(/[\s\-_.]/g, '').toUpperCase();
  }

  /**
   * Parses CSV or Excel buffer exported from GPS provider (e.g. Navilap)
   */
  public parseGpsFile(fileBuffer: Buffer): GpsRow[] {
    const workbook = xlsx.read(fileBuffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rows = xlsx.utils.sheet_to_json<Record<string, any>>(sheet);

    const parsedRecords: GpsRow[] = [];

    for (const row of rows) {
      // Find key matching vehicle / reg / plate
      const vehicleKey = Object.keys(row).find((k) =>
        /vehicle|reg|plate|bus|car|device/i.test(k)
      );
      // Find key matching date / timestamp
      const dateKey = Object.keys(row).find((k) =>
        /date|time|day/i.test(k)
      );
      // Find distance / km / odometer keys
      const distKey = Object.keys(row).find((k) =>
        /distance|km|travelled|total.*km/i.test(k)
      );
      const startKmKey = Object.keys(row).find((k) =>
        /start.*km|start.*odo/i.test(k)
      );
      const endKmKey = Object.keys(row).find((k) =>
        /end.*km|end.*odo/i.test(k)
      );

      const rawVehicle = vehicleKey ? String(row[vehicleKey]) : '';
      const vehicleRegistration = this.normalizeVehicleNumber(rawVehicle);
      if (!vehicleRegistration) continue;

      let dateStr = new Date().toISOString().split('T')[0];
      if (dateKey && row[dateKey]) {
        const d = new Date(row[dateKey]);
        if (!isNaN(d.getTime())) {
          dateStr = d.toISOString().split('T')[0];
        } else if (typeof row[dateKey] === 'string') {
          dateStr = row[dateKey].trim();
        }
      }

      const startKm = startKmKey && !isNaN(Number(row[startKmKey])) ? Number(row[startKmKey]) : null;
      const endKm = endKmKey && !isNaN(Number(row[endKmKey])) ? Number(row[endKmKey]) : null;
      let distanceKm = distKey && !isNaN(Number(row[distKey])) ? Number(row[distKey]) : null;

      if (distanceKm === null && startKm !== null && endKm !== null && endKm >= startKm) {
        distanceKm = endKm - startKm;
      }

      parsedRecords.push({
        vehicleRegistration,
        date: dateStr,
        startKm,
        endKm,
        distanceKm,
        rawData: row,
      });
    }

    return parsedRecords;
  }

  /**
   * Imports GPS export file, saves records, and stores audit
   */
  public async importGpsFile(fileBuffer: Buffer, fileName: string, importedBy: string) {
    const parsedRecords = this.parseGpsFile(fileBuffer);
    logger.info(`Parsed ${parsedRecords.length} GPS records from ${fileName}`);

    const gpsImport = await prisma.gpsImport.create({
      data: {
        fileName,
        originalPath: `./uploads/gps/${Date.now()}_${fileName}`,
        importedBy,
        recordCount: parsedRecords.length,
        status: 'PROCESSING',
        importedAt: new Date(),
      },
    });

    try {
      for (const rec of parsedRecords) {
        await prisma.gpsRecord.create({
          data: {
            gpsImportId: gpsImport.id,
            vehicleRegistration: rec.vehicleRegistration,
            recordDate: new Date(rec.date),
            startKm: rec.startKm,
            endKm: rec.endKm,
            distanceKm: rec.distanceKm,
            rawData: JSON.stringify(rec.rawData),
          },
        });
      }

      await prisma.gpsImport.update({
        where: { id: gpsImport.id },
        data: { status: 'DONE' },
      });

      return {
        importId: gpsImport.id,
        recordCount: parsedRecords.length,
        status: 'DONE',
      };
    } catch (err: any) {
      logger.error('Failed to save GPS records:', err);
      await prisma.gpsImport.update({
        where: { id: gpsImport.id },
        data: { status: 'FAILED', errorMessage: err.message },
      });
      throw err;
    }
  }

  /**
   * Compares register reports with GPS records for a specific date
   */
  public async compareWithReports(dateStr: string): Promise<ComparisonResult[]> {
    const targetDate = new Date(dateStr);
    const startOfDay = new Date(targetDate.setHours(0, 0, 0, 0));
    const endOfDay = new Date(targetDate.setHours(23, 59, 59, 999));

    // 1. Fetch reports for the date
    const reports = await prisma.dailyReport.findMany({
      where: {
        reportDate: { gte: startOfDay, lte: endOfDay },
      },
      include: {
        vehicle: true,
        driver: true,
      },
    });

    // 2. Fetch GPS records for the date
    const gpsRecords = await prisma.gpsRecord.findMany({
      where: {
        recordDate: { gte: startOfDay, lte: endOfDay },
      },
    });

    const results: ComparisonResult[] = [];
    const processedVehicles = new Set<string>();

    for (const report of reports) {
      const reg = this.normalizeVehicleNumber(report.vehicle.registrationNumber);
      processedVehicles.add(reg);

      const matchingGps = gpsRecords.find(
        (g) => this.normalizeVehicleNumber(g.vehicleRegistration) === reg
      );

      const reportDist = report.distanceKm ?? 0;
      const gpsDist = matchingGps ? (matchingGps.distanceKm ?? 0) : null;

      if (gpsDist === null) {
        results.push({
          vehicleRegistration: reg,
          date: dateStr,
          reportDistanceKm: reportDist,
          gpsDistanceKm: null,
          differenceKm: null,
          differencePercent: null,
          isSuspicious: false,
          status: 'MISSING_GPS',
          driverName: report.driver.name,
        });
      } else {
        const diff = Math.abs(reportDist - gpsDist);
        const diffPercent = gpsDist > 0 ? (diff / gpsDist) * 100 : 0;
        const isSuspicious = diffPercent > 10; // >10% discrepancy flagged

        results.push({
          vehicleRegistration: reg,
          date: dateStr,
          reportDistanceKm: reportDist,
          gpsDistanceKm: gpsDist,
          differenceKm: Math.round(diff * 100) / 100,
          differencePercent: Math.round(diffPercent * 10) / 10,
          isSuspicious,
          status: isSuspicious ? 'DISCREPANCY' : 'MATCH',
          driverName: report.driver.name,
        });
      }
    }

    // Check GPS records without reports
    for (const gps of gpsRecords) {
      const reg = this.normalizeVehicleNumber(gps.vehicleRegistration);
      if (!processedVehicles.has(reg)) {
        processedVehicles.add(reg);
        results.push({
          vehicleRegistration: reg,
          date: dateStr,
          reportDistanceKm: null,
          gpsDistanceKm: gps.distanceKm ?? 0,
          differenceKm: null,
          differencePercent: null,
          isSuspicious: true,
          status: 'MISSING_REPORT',
          driverName: null,
        });
      }
    }

    return results;
  }
}

export const gpsService = new GpsService();
export default gpsService;
