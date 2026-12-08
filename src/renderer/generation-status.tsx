import type { GenerationJob } from '../shared/generation.ts';

const labels: Record<GenerationJob['status'], string> = {
  queued: 'Queued', running: 'Rendering', succeeded: 'Completed', failed: 'Failed', cancelled: 'Cancelled',
};

// A cancelled or failed job keeps its last phase and progress, so the status word is what tells
// the two apart from a render that is still going.
export function GenerationStatus({ job }: { job: GenerationJob }) {
  const done = job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled';
  return (
    <span className={`generation-status ${job.status}`}>
      <strong>{labels[job.status]}</strong>
      {!done && <span> · {job.phase} · {Math.round(job.progress)}%</span>}
      {job.status === 'cancelled' && <span> · nothing was published</span>}
      {job.status === 'failed' && <span> · nothing was published</span>}
      {job.error && <em role="alert">{job.error}</em>}
    </span>
  );
}
