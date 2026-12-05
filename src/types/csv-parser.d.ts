declare module 'csv-parser' {
  import { Transform } from 'stream';

  interface CsvParserOptions {
    separator?: string;
    newline?: string;
    quoteChar?: string;
    escapeChar?: string;
    strict?: boolean;
    headers?: string[] | false;
    mapHeaders?: (args: { header: string; index: number }) => string | null;
    mapValues?: (args: { header: string; index: number; value: any }) => any;
    raw?: boolean;
    skipLines?: number;
    maxRowBytes?: number;
    skipComments?: boolean | string;
    bom?: boolean;
  }

  function csvParser(options?: CsvParserOptions | string[], headers?: string[]): Transform;

  export = csvParser;
}
