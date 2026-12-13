export type ApiErrorStatus = 400 | 404 | 503;

export class ApiError extends Error {
  constructor(
    readonly status: ApiErrorStatus,
    readonly code: string,
    readonly publicMessage: string,
  ) {
    super(publicMessage);
    this.name = "ApiError";
  }
}

export class ConfigurationError extends Error {
  constructor() {
    super("API configuration is invalid");
    this.name = "ConfigurationError";
  }
}

export class DatabaseUnavailableError extends Error {
  constructor() {
    super("Supabase request failed");
    this.name = "DatabaseUnavailableError";
  }
}
