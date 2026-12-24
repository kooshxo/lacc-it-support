export default function InfrastructureLoading() {
  return (
    <div className="animate-pulse space-y-4" aria-label="Loading infrastructure reference">
      <div className="h-8 w-64 rounded bg-muted" />
      <div className="h-4 w-96 max-w-full rounded bg-muted" />
      <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <div className="h-72 rounded-xl border bg-card" />
        <div className="h-[32rem] rounded-xl border bg-card" />
      </div>
    </div>
  );
}
