// Pure helpers for the builder's plan-card button.

export type BuilderButtonAction = 'build';

export interface BuilderButtonRef {
  action: BuilderButtonAction;
  jobId: number;
}

const PREFIX = 'builder:build:';

/** Custom id of the "Approve & build" button on a job's plan card. */
export function builderBuildButtonId(jobId: number): string {
  return `${PREFIX}${jobId}`;
}

/** Parse a `builder:*` custom id; null for anything else or a malformed id. */
export function parseBuilderButtonId(customId: string): BuilderButtonRef | null {
  if (!customId.startsWith(PREFIX)) return null;
  const raw = customId.slice(PREFIX.length);
  if (!/^\d+$/.test(raw)) return null;
  const jobId = Number(raw);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) return null;
  return { action: 'build', jobId };
}

/** The requester or an admin may press the build button. */
export function canUseBuilderButton(opts: { userId: string; requesterId: string; admin: boolean }): boolean {
  return opts.admin || opts.userId === opts.requesterId;
}
