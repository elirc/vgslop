import { errorMessage } from './errorMessage';

export interface ErrorNoteProps {
  /** An Error/ApiClientError, a message string, or null/undefined (renders nothing). */
  error: unknown;
}

export function ErrorNote({ error }: ErrorNoteProps) {
  if (error === null || error === undefined || error === '') return null;
  return (
    <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {errorMessage(error)}
    </div>
  );
}
