import { Database } from "bun:sqlite";
import type { D1Database, D1PreparedStatement, D1Result } from "../src/types.ts";

class SqliteStatement implements D1PreparedStatement {
  private params: unknown[] = [];

  constructor(
    private readonly db: Database,
    private readonly sql: string,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.params = values;
    return this;
  }

  async run(): Promise<D1Result> {
    this.db.run(this.sql, ...this.params);
    return { success: true };
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    return { results: this.db.query(this.sql).all(...this.params) as T[] };
  }
}

/**
 * Small adapter over bun:sqlite that exposes the same calls the Worker
 * uses from D1: prepare, bind, and batch as one transaction.
 */
export class SqliteDatabase implements D1Database {
  constructor(private readonly db: Database) {}

  static inMemory(): SqliteDatabase {
    return new SqliteDatabase(new Database(":memory:"));
  }

  prepare(query: string): D1PreparedStatement {
    return new SqliteStatement(this.db, query);
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    this.db.run("BEGIN");
    try {
      const results: D1Result[] = [];
      for (const statement of statements) {
        if (!(statement instanceof SqliteStatement)) {
          throw new Error("batch expects statements from this database");
        }
        results.push(await statement.run());
      }
      this.db.run("COMMIT");
      return results;
    } catch (error) {
      try {
        this.db.run("ROLLBACK");
      } catch {
        // The transaction may already be gone; report the original error.
      }
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
