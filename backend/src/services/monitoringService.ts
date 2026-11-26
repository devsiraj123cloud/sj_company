import { Driver } from '@prisma/client';
import prisma from '../config/database';
import { cancelPendingRetries } from './callService';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MonitoringResult {
  date: string;
  submitted: Driver[];
  missing: Driver[];
  totalActive: number;
  submittedCount: number;
  missingCount: number;
}

// ---------------------------------------------------------------------------
// Daily state (in-memory, reset at midnight)
// ---------------------------------------------------------------------------

/** Tracks drivers who have been confirmed submitted this cycle (supplementing DB) */
const confirmedSubmitted = new Set<string>(); // driverId

// ---------------------------------------------------------------------------
// Core monitoring functions
// ---------------------------------------------------------------------------

/**
 * Returns all ACTIVE drivers and classifies them as submitted or missing for
 * the given date (defaults to today).
 * "Submitted" means they have a DailyReport with status APPROVED or PENDING.
 */
export async function checkDailySubmissions(date?: string): Promise<MonitoringResult> {
  const targetDate = date ? new Date(date) : new Date();
  targetDate.setHours(0, 0, 0, 0);

  const nextDay = new Date(targetDate);
  nextDay.setDate(nextDay.getDate() + 1);

  const [activeDrivers, reports] = await Promise.all([
    prisma.driver.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { name: 'asc' },
    }),
    prisma.dailyReport.findMany({
      where: {
        reportDate: { gte: targetDate, lt: nextDay },
        status: { in: ['APPROVED', 'PENDING'] },
      },
      select: { driverId: true },
    }),
  ]);

  const submittedIds = new Set<string>(reports.map((r) => r.driverId));

  // Also consider in-memory confirmations
  for (const id of confirmedSubmitted) {
    submittedIds.add(id);
  }

  const submitted: Driver[] = [];
  const missing: Driver[] = [];

  for (const driver of activeDrivers) {
    if (submittedIds.has(driver.id)) {
      submitted.push(driver);
    } else {
      missing.push(driver);
    }
  }

  const dateStr = targetDate.toISOString().split('T')[0];

  return {
    date: dateStr,
    submitted,
    missing,
    totalActive: activeDrivers.length,
    submittedCount: submitted.length,
    missingCount: missing.length,
  };
}

/**
 * Returns only the drivers who have NOT submitted for the given date.
 */
export async function getMissingDrivers(date?: string): Promise<Driver[]> {
  const result = await checkDailySubmissions(date);
  return result.missing;
}

/**
 * Marks a driver as submitted for the given date, cancelling any pending call retries.
 */
export function markDriverSubmitted(driverId: string, date: string): void {
  confirmedSubmitted.add(driverId);
  cancelPendingRetries(driverId, date);
  console.log(`monitoringService: driver ${driverId} marked submitted for ${date}`);
}

/**
 * Resets the daily in-memory state. Called by the midnight cron job.
 */
export function runMidnightReset(): void {
  confirmedSubmitted.clear();
  console.log('monitoringService: midnight reset complete — daily state cleared');
}
