import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding database...');

  // ---------------------------------------------------------------------------
  // Admin user
  // ---------------------------------------------------------------------------
  const passwordHash = await bcrypt.hash('Admin@123', 12);

  const admin = await prisma.adminUser.upsert({
    where: { email: 'admin@dstravels.com' },
    update: {},
    create: {
      email: 'admin@dstravels.com',
      passwordHash,
      name: 'Super Admin',
      role: 'SUPER_ADMIN',
      isActive: true,
    },
  });
  console.log(`✅ Admin user: ${admin.email}`);

  // ---------------------------------------------------------------------------
  // System settings
  // ---------------------------------------------------------------------------
  const settings = [
    { key: 'SUBMISSION_DEADLINE', value: '21:30', description: 'Daily report submission deadline (HH:mm)' },
    { key: 'MAX_CALL_RETRIES', value: '2', description: 'Maximum automated call retry attempts' },
    { key: 'RETRY_INTERVAL_MINUTES', value: '15', description: 'Minutes between call retry attempts' },
    { key: 'PRODUCTION_MODE', value: 'false', description: 'Set true to enable live WhatsApp/Plivo integrations' },
  ];

  for (const setting of settings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: { value: setting.value },
      create: setting,
    });
  }
  console.log(`✅ System settings seeded (${settings.length})`);

  // ---------------------------------------------------------------------------
  // Sample vehicles: KL05AB1234 through KL05AB1238
  // ---------------------------------------------------------------------------
  const vehicleData = [
    { registrationNumber: 'KL05AB1234', make: 'Tata', model: 'Ace', year: 2021 },
    { registrationNumber: 'KL05AB1235', make: 'Tata', model: 'Ace', year: 2021 },
    { registrationNumber: 'KL05AB1236', make: 'Mahindra', model: 'Bolero Pickup', year: 2022 },
    { registrationNumber: 'KL05AB1237', make: 'Mahindra', model: 'Bolero Pickup', year: 2022 },
    { registrationNumber: 'KL05AB1238', make: 'Ashok Leyland', model: 'Dost', year: 2020 },
  ];

  for (const v of vehicleData) {
    await prisma.vehicle.upsert({
      where: { registrationNumber: v.registrationNumber },
      update: {},
      create: { ...v, status: 'ACTIVE' },
    });
  }
  console.log(`✅ Vehicles seeded (${vehicleData.length})`);

  // ---------------------------------------------------------------------------
  // Sample drivers (10; real 67 will be bulk-imported via Excel later)
  // ---------------------------------------------------------------------------
  const driverData = [
    { name: 'Rajan Kumar',    mobileNumber: '9400100001', whatsappNumber: '9400100001' },
    { name: 'Suresh Nair',    mobileNumber: '9400100002', whatsappNumber: '9400100002' },
    { name: 'Biju Thomas',    mobileNumber: '9400100003', whatsappNumber: '9400100003' },
    { name: 'Anoop Menon',    mobileNumber: '9400100004', whatsappNumber: '9400100004' },
    { name: 'Shibu Varghese', mobileNumber: '9400100005', whatsappNumber: '9400100005' },
    { name: 'Sajan Philip',   mobileNumber: '9400100006', whatsappNumber: '9400100006' },
    { name: 'Manoj Pillai',   mobileNumber: '9400100007', whatsappNumber: '9400100007' },
    { name: 'Vinod Krishnan', mobileNumber: '9400100008', whatsappNumber: '9400100008' },
    { name: 'Arun Babu',      mobileNumber: '9400100009', whatsappNumber: '9400100009' },
    { name: 'Deepu Mathew',   mobileNumber: '9400100010', whatsappNumber: '9400100010' },
  ];

  for (const d of driverData) {
    await prisma.driver.upsert({
      where: { mobileNumber: d.mobileNumber },
      update: {},
      create: {
        ...d,
        status: 'ACTIVE',
        joiningDate: new Date('2024-01-01'),
      },
    });
  }
  console.log(`✅ Drivers seeded (${driverData.length})`);

  console.log('\n🎉 Seed complete!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
