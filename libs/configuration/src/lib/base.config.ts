import { Logger } from '@nestjs/common';
import { IsBoolean, IsNotEmpty, IsString, validateSync, ValidationError } from 'class-validator';

export class BaseConfiguration {
  @IsString()
  NODE_ENV: string;

  @IsBoolean()
  IS_DEV: boolean;

  @IsString()
  @IsNotEmpty()
  GLOBAL_PREFIX: string;

  constructor() {
    this.NODE_ENV = process.env['NODE_ENV'] || 'development';
    this.IS_DEV = this.NODE_ENV === 'development';
    this.GLOBAL_PREFIX = process.env['GLOBAL_PREFIX'] || 'api/v1';
  }

  validate() {
    const errors = validateSync(this);
    if (errors.length > 0) {
      Logger.error(BaseConfiguration.describe(errors), 'Configuration');
      throw new Error('Configuration is invalid');
    }
  }

  /** Liệt kê tên trường sai và lý do; không in giá trị vì có thể là mật khẩu. */
  private static describe(errors: ValidationError[], parent = ''): string[] {
    return errors.flatMap((error) => {
      const path = parent ? `${parent}.${error.property}` : error.property;
      const own = Object.values(error.constraints ?? {}).map((reason) => `${path}: ${reason}`);
      return [...own, ...BaseConfiguration.describe(error.children ?? [], path)];
    });
  }
}
