import prisma from '../config/database';

export interface CreateVehicleInput {
  registrationNumber: string;
  make: string;
  model: string;
  year: number;
  status?: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
  notes?: string;
}

export interface UpdateVehicleInput {
  make?: string;
  model?: string;
  year?: number;
  status?: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
  notes?: string;
}

export class VehicleService {
  public async getVehicles(params: {
    search?: string;
    status?: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (params.status) where.status = params.status;
    if (params.search) {
      where.OR = [
        { registrationNumber: { contains: params.search } },
        { make: { contains: params.search } },
        { model: { contains: params.search } },
      ];
    }

    const [vehicles, total] = await Promise.all([
      prisma.vehicle.findMany({
        where,
        skip,
        take: limit,
        orderBy: { registrationNumber: 'asc' },
        include: {
          assignments: {
            where: { isActive: true },
            include: { driver: true },
          },
          _count: {
            select: { reports: true, gpsRecords: true },
          },
        },
      }),
      prisma.vehicle.count({ where }),
    ]);

    const formatted = vehicles.map((v) => ({
      id: v.id,
      registrationNumber: v.registrationNumber,
      make: v.make,
      model: v.model,
      year: v.year,
      status: v.status,
      notes: v.notes,
      assignedDriver: v.assignments[0]?.driver || null,
      reportsCount: v._count.reports,
      gpsRecordsCount: v._count.gpsRecords,
    }));

    return {
      vehicles: formatted,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  public async getVehicleById(id: string) {
    const vehicle = await prisma.vehicle.findUnique({
      where: { id },
      include: {
        assignments: {
          include: { driver: true },
          orderBy: { assignedDate: 'desc' },
        },
        reports: {
          take: 20,
          orderBy: { reportDate: 'desc' },
          include: { driver: true },
        },
        gpsRecords: {
          take: 20,
          orderBy: { recordDate: 'desc' },
        },
      },
    });

    if (!vehicle) throw new Error('Vehicle not found');
    return vehicle;
  }

  public async createVehicle(input: CreateVehicleInput) {
    const cleanReg = input.registrationNumber.replace(/[\s\-_.]/g, '').toUpperCase();
    const existing = await prisma.vehicle.findUnique({
      where: { registrationNumber: cleanReg },
    });

    if (existing) {
      throw new Error(`Vehicle ${cleanReg} is already registered`);
    }

    return prisma.vehicle.create({
      data: {
        registrationNumber: cleanReg,
        make: input.make.trim(),
        model: input.model.trim(),
        year: input.year,
        status: input.status || 'ACTIVE',
        notes: input.notes,
      },
    });
  }

  public async updateVehicle(id: string, input: UpdateVehicleInput) {
    return prisma.vehicle.update({
      where: { id },
      data: {
        make: input.make !== undefined ? input.make.trim() : undefined,
        model: input.model !== undefined ? input.model.trim() : undefined,
        year: input.year !== undefined ? input.year : undefined,
        status: input.status !== undefined ? input.status : undefined,
        notes: input.notes !== undefined ? input.notes : undefined,
      },
    });
  }
}

export const vehicleService = new VehicleService();
export default vehicleService;
