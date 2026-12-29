/* A problem the person can be told about. Anything else is logged and shown as a general message. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryIn: number | undefined;
  /* What to say beside each field of a form. */
  readonly fields: Record<string, string> | undefined;

  constructor(code: string, message: string, status = 400, retryIn?: number, fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryIn = retryIn;
    this.fields = fields;
  }
}
