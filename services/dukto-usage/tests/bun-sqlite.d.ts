declare module "bun:sqlite" {
  export interface Statement {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  }

  export class Database {
    constructor(filename?: string);
    run(...params: unknown[]): unknown;
    query(sql: string): Statement;
    close(): void;
    readonly inTransaction: boolean;
  }
}
