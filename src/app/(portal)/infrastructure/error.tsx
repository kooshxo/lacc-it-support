"use client";

export default function InfrastructureError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-xl rounded-xl border bg-card p-6">
      <h1 className="text-xl font-semibold">Infrastructure reference is unavailable</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        The restricted document store could not be read. No document details are shown here.
      </p>
      <button
        className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        onClick={reset}
      >
        Try again
      </button>
    </div>
  );
}
