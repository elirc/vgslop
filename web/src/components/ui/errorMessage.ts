/** Best-effort human message from anything thrown (ApiClientError carries the server message). */
export function errorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}
