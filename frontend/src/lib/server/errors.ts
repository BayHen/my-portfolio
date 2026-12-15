export class AppError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (kind: string) =>
  new AppError("not_found", 404, `${kind} not found.`);
