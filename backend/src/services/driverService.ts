import prisma from '../config/database';
import * as xlsx from 'xlsx';
import logger from '../config/logger';

export interface CreateDriverInput {
  name: string;
  mobileNumber: string;
  whatsappNumber?: string;
  notes?: string;
  assignedVehicleId?: string;
}

export interface UpdateDriverInput {
  name?: string;
  mobileNumber?: string;
  whatsappNumber?: string;
  notes?: string;
  status?: 'ACTIVE' | 'INACTIVE';
  assignedVehicleId?: string;
}

export class DriverService {
  /**
   * List drivers with pagination, search, and status filter
   */
  public async getDrivers(params: {
    search?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (params.status) {
      where.status = params.status;
    }

    if (params.search) {
      where.OR = [
        { name: { contains: params.search } },
        { mobileNumber: { contains: params.search } },
        { whatsappNumber: { contains: params.search } },
        { driverId: { contains: params.search } },
      ];
    }

    const [drivers, total] = await Promise.all([
      prisma.driver.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
        include: {
          vehicles: {
            where: { isActive: true },
            include: { vehicle: true },
          },
          _count: {
            select: { reports: true, callRecords: true },
          },
        },
      }),
      prisma.driver.count({ where }),
    ]);

    const formatted = drivers.map((d) => ({
      id: d.id,
      driverId: d.driverId,
      name: d.name,
      mobileNumber: d.mobileNumber,
      whatsappNumber: d.whatsappNumber,
      status: d.status,
      joiningDate: d.joiningDate,
      notes: d.notes,
      createdAt: d.createdAt,
      currentVehicle: d.vehicles[0]?.vehicle || null,
      reportsCount: d._count.reports,
      callsCount: d._count.callRecords,
    }));

    return {
      drivers: formatted,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Get single driver by ID
   */
  public async getDriverById(id: string) {
    const driver = await prisma.driver.findUnique({
      where: { id },
      include: {
        vehicles: {
          include: { vehicle: true },
          orderBy: { assignedDate: 'desc' },
        },
        reports: {
          take: 10,
          orderBy: { reportDate: 'desc' },
          include: { vehicle: true },
        },
        callRecords: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!driver) {
      throw new Error('Driver not found');
    }

    return driver;
  }

  /**
   * Create new driver and optional initial vehicle assignment
   */
  public async createDriver(input: CreateDriverInput) {
    // Check duplicate phone
    const existing = await prisma.driver.findUnique({
      where: { mobileNumber: input.mobileNumber.trim() },
    });

    if (existing) {
      throw new Error(`A driver with mobile number ${input.mobileNumber} already exists`);
    }

    // Auto-generate clean driver ID
    const count = await prisma.driver.count();
    const generatedId = `DRV${String(count + 1).padStart(4, '0')}`;

    const driver = await prisma.driver.create({
      data: {
        driverId: generatedId,
        name: input.name.trim(),
        mobileNumber: input.mobileNumber.trim(),
        whatsappNumber: (input.whatsappNumber || input.mobileNumber).trim(),
        notes: input.notes,
        status: 'ACTIVE',
        joiningDate: new Date(),
      },
    });

    // Handle vehicle assignment if provided
    if (input.assignedVehicleId) {
      await this.assignVehicle(driver.id, input.assignedVehicleId);
    }

    return driver;
  }

  /**
   * Update driver details
   */
  public async updateDriver(id: string, input: UpdateDriverInput) {
    const driver = await prisma.driver.findUnique({ where: { id } });
    if (!driver) throw new Error('Driver not found');

    if (input.mobileNumber && input.mobileNumber !== driver.mobileNumber) {
      const existing = await prisma.driver.findUnique({
        where: { mobileNumber: input.mobileNumber.trim() },
      });
      if (existing) {
        throw new Error(`Mobile number ${input.mobileNumber} is already in use`);
      }
    }

    const updated = await prisma.driver.update({
      where: { id },
      data: {
        name: input.name !== undefined ? input.name.trim() : undefined,
        mobileNumber: input.mobileNumber !== undefined ? input.mobileNumber.trim() : undefined,
        whatsappNumber: input.whatsappNumber !== undefined ? input.whatsappNumber.trim() : undefined,
        notes: input.notes !== undefined ? input.notes : undefined,
        status: input.status !== undefined ? input.status : undefined,
      },
    });

    if (input.assignedVehicleId) {
      await this.assignVehicle(id, input.assignedVehicleId);
    }

    return updated;
  }

  /**
   * Deactivate driver (soft delete)
   */
  public async deactivateDriver(id: string) {
    return prisma.driver.update({
      where: { id },
      data: { status: 'INACTIVE' },
    });
  }

  /**
   * Assign or reassign vehicle, preserving history
   */
  public async assignVehicle(driverId: string, vehicleId: string) {
    const now = new Date();

    // 1. Deactivate current active assignments for this driver
    await prisma.driverVehicleAssignment.updateMany({
      where: { driverId, isActive: true },
      data: { isActive: false, unassignedDate: now },
    });

    // 2. Also deactivate if this vehicle is currently assigned to another driver
    await prisma.driverVehicleAssignment.updateMany({
      where: { vehicleId, isActive: true },
      data: { isActive: false, unassignedDate: now },
    });

    // 3. Create new active assignment
    return prisma.driverVehicleAssignment.create({
      data: {
        driverId,
        vehicleId,
        assignedDate: now,
        isActive: true,
      },
    });
  }

  /**
   * Bulk import drivers from Excel workbook
   */
  public async importFromExcel(fileBuffer: Buffer) {
    const workbook = xlsx.read(fileBuffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = xlsx.utils.sheet_to_json<Record<string, any>>(sheet);

    let createdCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const name = String(row['Name'] || row['Driver Name'] || row['driver_name'] || '').trim();
      const mobile = String(row['Mobile'] || row['Phone'] || row['mobile_number'] || '').replace(/\D/g, '');
      const vehicleReg = String(row['Vehicle'] || row['Vehicle Reg'] || row['vehicle_number'] || '').trim();

      if (!name || !mobile) {
        skippedCount++;
        errors.push(`Row ${i + 2}: Missing required name or mobile number`);
        continue;
      }

      // Check duplicate
      const existing = await prisma.driver.findUnique({
        where: { mobileNumber: mobile },
      });

      if (existing) {
        skippedCount++;
        errors.push(`Row ${i + 2}: Mobile ${mobile} already registered (${name})`);
        continue;
      }

      const count = await prisma.driver.count();
      const driverId = `DRV${String(count + 1).padStart(4, '0')}`;

      const newDriver = await prisma.driver.create({
        data: {
          driverId,
          name,
          mobileNumber: mobile,
          whatsappNumber: mobile,
          status: 'ACTIVE',
          joiningDate: new Date(),
        },
      });

      // If vehicle specified, link it if exists
      if (vehicleReg) {
        const vehicle = await prisma.vehicle.findUnique({
          where: { registrationNumber: vehicleReg.replace(/[\s\-_.]/g, '').toUpperCase() },
        });
        if (vehicle) {
          await this.assignVehicle(newDriver.id, vehicle.id);
        }
      }

      createdCount++;
    }

    return {
      totalRows: rows.length,
      createdCount,
      skippedCount,
      errors,
    };
  }
}

export const driverService = new DriverService();
export default driverService;
