export type ShelfErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "AUTH_REQUIRED"
  | "UPSTREAM_ERROR"
  | "SANDBOX_ERROR"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

const HTTP_STATUS: Record<ShelfErrorCode, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  UPSTREAM_ERROR: 502,
  SANDBOX_ERROR: 400,
  INTERNAL_ERROR: 500,
};

const CLI_EXIT_CODE: Record<ShelfErrorCode, number> = {
  VALIDATION_ERROR: 2,
  NOT_FOUND: 3,
  CONFLICT: 2,
  AUTH_REQUIRED: 4,
  FORBIDDEN: 4,
  UPSTREAM_ERROR: 1,
  SANDBOX_ERROR: 1,
  INTERNAL_ERROR: 1,
};

export class ShelfError extends Error {
  readonly code: ShelfErrorCode;
  readonly httpStatus: number;
  readonly exitCode: number;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(
    code: ShelfErrorCode,
    message: string,
    opts?: { hint?: string; details?: unknown; cause?: unknown }
  ) {
    super(message, opts?.cause ? { cause: opts.cause } : undefined);
    this.name = "ShelfError";
    this.code = code;
    this.httpStatus = HTTP_STATUS[code];
    this.exitCode = CLI_EXIT_CODE[code];
    this.hint = opts?.hint;
    this.details = opts?.details;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export function toShelfError(err: unknown): ShelfError {
  if (err instanceof ShelfError) return err;
  if (err instanceof Error) {
    return new ShelfError("INTERNAL_ERROR", err.message, { cause: err });
  }
  return new ShelfError("INTERNAL_ERROR", String(err));
}
