import { Type } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { FilesModule } from './files/files.module';
import { MediaModule } from './media/media.module';
import { SettingsModule } from './settings/settings.module';
import { StaffAppointmentModule } from './staff-appointment/staff-appointment.module';

/** Các module BFF của nhóm nền tảng: ai, media, files, staff-appointment, settings. Thêm module mới của nhóm vào mảng này; không sửa app.module.ts. */
export const PLATFORM_MODULES: Type[] = [AiModule, MediaModule, FilesModule, StaffAppointmentModule, SettingsModule];
