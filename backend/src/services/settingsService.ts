import prisma from '../config/database';
import logger from '../config/logger';

export class SettingsService {
  public async getAllSettings(): Promise<Record<string, string>> {
    const settings = await prisma.systemSetting.findMany();
    const result: Record<string, string> = {};
    for (const s of settings) {
      result[s.key] = s.value;
    }
    return result;
  }

  public async getSetting(key: string, defaultValue = ''): Promise<string> {
    const setting = await prisma.systemSetting.findUnique({
      where: { key },
    });
    return setting ? setting.value : defaultValue;
  }

  public async updateSettings(settings: Record<string, string>): Promise<void> {
    for (const [key, value] of Object.entries(settings)) {
      await prisma.systemSetting.upsert({
        where: { key },
        update: { value: String(value) },
        create: {
          key,
          value: String(value),
          description: `Configured via dashboard`,
        },
      });
    }
    logger.info(`System settings updated: ${Object.keys(settings).join(', ')}`);
  }
}

export const settingsService = new SettingsService();
export default settingsService;
