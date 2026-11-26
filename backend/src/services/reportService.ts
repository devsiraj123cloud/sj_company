import prisma from '../config/database';
import logger from '../config/logger';

export interface CreateReportInput {
  driverId: string;
  vehicleId: string;
  reportDate: string; // YYYY-MM-DD
  startingKm?: number | null;
  endingKm?: number | null;
  distanceKm?: number | null;
  startingTime?: string | null;
  endingTime?: string | null;
  dutyHours?: number | null;
  aiConfidence?: number | null;
  requiresReview?: boolean;
  whatsappMessageId?: string | null;
  originalImagePath?: string | null;
  extractedJson?: Record<string, any> | null;
  status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVIEW';
  adminNotes?: string | null;
}

export interface CorrectReportInput {
  startingKm?: number;
  endingKm?: number;
  distanceKm?: number;
  startingTime?: string;
  endingTime?: string;
  vehicleId?: string;
  adminNotes?: string;
  reviewedBy: string; // admin user id
}

export class ReportService {
  /**
   * List reports with filtering and pagination
   */
  public async getReports(params: {
    date?: string;
    driverId?: string;
    vehicleId?: string;
    status?: string;
    requiresReview?: boolean;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (params.date) {
      const d = new Date(params.date);
      const startOfDay = new Date(d.setHours(0, 0, 0, 0));
      const endOfDay = new Date(d.setHours(23, 59, 59, 999));
      where.reportDate = { gte: startOfDay, lte: endOfDay };
    }

    if (params.driverId) where.driverId = params.driverId;
    if (params.vehicleId) where.vehicleId = params.vehicleId;
    if (params.status) where.status = params.status;
    if (params.requiresReview !== undefined) where.requiresReview = params.requiresReview;

    const [reports, total] = await Promise.all([
      prisma.dailyReport.findMany({
        where,
        skip,
        take: limit,
        orderBy: { reportDate: 'desc' },
        include: {
          driver: true,
          vehicle: true,
          manualReviews: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { admin: { select: { name: true, email: true } } },
          },
        },
      }),
      prisma.dailyReport.count({ where }),
    ]);

    return {
      reports,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Get single report by ID
   */
  public async getReportById(id: string) {
    const report = await prisma.dailyReport.findUnique({
      where: { id },
      include: {
        driver: true,
        vehicle: true,
        manualReviews: {
          include: { admin: { select: { name: true, email: true } } },
          orderBy: { createdAt: 'desc' },
        },
        excelSyncLogs: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!report) throw new Error('Report not found');
    return report;
  }

  /**
   * Create daily report with duplicate prevention & validation
   */
  public async createReport(input: CreateReportInput) {
    const reportDateObj = new Date(input.reportDate);
    const startOfDay = new Date(reportDateObj.setHours(0, 0, 0, 0));
    const endOfDay = new Date(reportDateObj.setHours(23, 59, 59, 999));

    // Check duplicate submission for driver + date
    const existing = await prisma.dailyReport.findFirst({
      where: {
        driverId: input.driverId,
        reportDate: { gte: startOfDay, lte: endOfDay },
      },
    });

    if (existing) {
      throw new Error(`Report for driver on ${input.reportDate.split('T')[0]} already exists (ID: ${existing.id})`);
    }

    // Validate odometer readings
    let distance = input.distanceKm;
    if (input.startingKm !== undefined && input.endingKm !== undefined && input.startingKm !== null && input.endingKm !== null) {
      if (input.endingKm < input.startingKm) {
        throw new Error(`Ending KM (${input.endingKm}) cannot be less than starting KM (${input.startingKm})`);
      }
      distance = input.endingKm - input.startingKm;
    }

    // Calculate duty hours if times are provided
    let dutyHours = input.dutyHours;
    if (input.startingTime && input.endingTime) {
      const [sh, sm] = input.startingTime.split(':').map(Number);
      const [eh, em] = input.endingTime.split(':').map(Number);
      let minutes = eh * 60 + em - (sh * 60 + sm);
      if (minutes < 0) minutes += 24 * 60; // Crosses midnight
      dutyHours = Math.round((minutes / 60) * 10) / 10;
    }

    const status = input.status || (input.requiresReview ? 'REVIEW' : 'APPROVED');

    const report = await prisma.dailyReport.create({
      data: {
        reportDate: new Date(input.reportDate),
        driverId: input.driverId,
        vehicleId: input.vehicleId,
        whatsappMessageId: input.whatsappMessageId,
        originalImagePath: input.originalImagePath,
        extractedJson: input.extractedJson ? JSON.stringify(input.extractedJson) : null,
        startingKm: input.startingKm,
        endingKm: input.endingKm,
        distanceKm: distance,
        startingTime: input.startingTime,
        endingTime: input.endingTime,
        dutyHours,
        aiConfidence: input.aiConfidence,
        requiresReview: input.requiresReview || false,
        status,
        adminNotes: input.adminNotes,
        originalValues: JSON.stringify({
          startingKm: input.startingKm,
          endingKm: input.endingKm,
          distanceKm: distance,
          startingTime: input.startingTime,
          endingTime: input.endingTime,
        }),
      },
      include: {
        driver: true,
        vehicle: true,
      },
    });

    logger.info(`Daily report created: ${report.id} for driver ${input.driverId}`);
    return report;
  }

  /**
   * Approve report
   */
  public async approveReport(id: string, adminUserId: string) {
    const report = await this.getReportById(id);

    const updated = await prisma.dailyReport.update({
      where: { id },
      data: {
        status: 'APPROVED',
        requiresReview: false,
      },
    });

    await prisma.manualReview.create({
      data: {
        reportId: id,
        reviewedBy: adminUserId,
        action: 'APPROVED',
        originalData: report.originalValues || JSON.stringify(report),
        notes: 'Approved by administrator',
      },
    });

    return updated;
  }

  /**
   * Reject report
   */
  public async rejectReport(id: string, adminUserId: string, reason: string) {
    const report = await this.getReportById(id);

    const updated = await prisma.dailyReport.update({
      where: { id },
      data: {
        status: 'REJECTED',
        adminNotes: reason,
      },
    });

    await prisma.manualReview.create({
      data: {
        reportId: id,
        reviewedBy: adminUserId,
        action: 'REJECTED',
        originalData: report.originalValues || JSON.stringify(report),
        notes: reason,
      },
    });

    return updated;
  }

  /**
   * Correct report with original values preserved
   */
  public async correctReport(id: string, input: CorrectReportInput) {
    const current = await this.getReportById(id);

    let startKm = input.startingKm !== undefined ? input.startingKm : current.startingKm;
    let endKm = input.endingKm !== undefined ? input.endingKm : current.endingKm;
    let distance = input.distanceKm;

    if (startKm !== null && endKm !== null && startKm !== undefined && endKm !== undefined) {
      if (endKm < startKm) {
        throw new Error(`Ending KM (${endKm}) cannot be less than starting KM (${startKm})`);
      }
      if (distance === undefined || distance === null) {
        distance = endKm - startKm;
      }
    }

    const correctedData = {
      startingKm: startKm,
      endingKm: endKm,
      distanceKm: distance,
      startingTime: input.startingTime ?? current.startingTime,
      endingTime: input.endingTime ?? current.endingTime,
      vehicleId: input.vehicleId ?? current.vehicleId,
    };

    const updated = await prisma.dailyReport.update({
      where: { id },
      data: {
        startingKm: startKm,
        endingKm: endKm,
        distanceKm: distance,
        startingTime: correctedData.startingTime,
        endingTime: correctedData.endingTime,
        vehicleId: correctedData.vehicleId,
        status: 'APPROVED',
        requiresReview: false,
        adminNotes: input.adminNotes ?? current.adminNotes,
        correctedValues: JSON.stringify(correctedData),
        correctedBy: input.reviewedBy,
        correctedAt: new Date(),
      },
    });

    await prisma.manualReview.create({
      data: {
        reportId: id,
        reviewedBy: input.reviewedBy,
        action: 'CORRECTED',
        originalData: current.originalValues || JSON.stringify(current),
        correctedData: JSON.stringify(correctedData),
        notes: input.adminNotes || 'Manual correction by administrator',
      },
    });

    return updated;
  }

  /**
   * Get pending reviews
   */
  public async getPendingReviews() {
    return prisma.dailyReport.findMany({
      where: {
        OR: [{ requiresReview: true }, { status: 'REVIEW' }],
      },
      include: {
        driver: true,
        vehicle: true,
      },
      orderBy: { reportDate: 'desc' },
    });
  }
}

export const reportService = new ReportService();
export default reportService;
