import { DefaultNamingStrategy, NamingStrategyInterface } from 'typeorm';

const toSnakeCase = (name: string): string => {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
};

/**
 * Entity viết camelCase, cột trong PostgreSQL là snake_case (theo ERD của tài liệu thiết kế).
 * Tên bảng do từng entity tự khai trong `@Entity({ name })`, nên ở đây chỉ đổi tên cột và khoá ngoại.
 */
export class SnakeNamingStrategy extends DefaultNamingStrategy implements NamingStrategyInterface {
  override columnName(propertyName: string, customName: string, embeddedPrefixes: string[]): string {
    const prefix = embeddedPrefixes.map(toSnakeCase).join('_');
    const column = customName || toSnakeCase(propertyName);
    return prefix ? `${prefix}_${column}` : column;
  }

  override relationName(propertyName: string): string {
    return toSnakeCase(propertyName);
  }

  override joinColumnName(relationName: string, referencedColumnName: string): string {
    return toSnakeCase(`${relationName}_${referencedColumnName}`);
  }

  override joinTableColumnName(tableName: string, propertyName: string, columnName?: string): string {
    return columnName || toSnakeCase(`${tableName}_${propertyName}`);
  }
}
