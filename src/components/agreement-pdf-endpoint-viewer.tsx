"use client";

import { useEffect, useState } from "react";
import { AgreementPdfViewer } from "@/components/agreement-pdf-viewer";

type AgreementPdfEndpointViewerProps = {
  src: string;
  title: string;
};

export function AgreementPdfEndpointViewer({ src, title }: AgreementPdfEndpointViewerProps) {
  const [result, setResult] = useState<{ src: string; data: Uint8Array | null; error: string }>({ src: "", data: null, error: "" });
  const data = result.src === src ? result.data : null;
  const error = result.src === src ? result.error : "";

  useEffect(() => {
    const controller = new AbortController();

    void fetch(src, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("PDF request failed");
        return new Uint8Array(await response.arrayBuffer());
      })
      .then((pdfData) => {
        if (!controller.signal.aborted) setResult({ src, data: pdfData, error: "" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ src, data: null, error: "The stored PDF preview could not be loaded. Use Open or download PDF to review the signed document." });
      });

    return () => controller.abort();
  }, [src]);

  if (error) return <p role="alert" className="border-t bg-amber-50 p-4 text-sm text-amber-950">{error}</p>;
  if (!data) return <div role="status" className="grid min-h-80 place-items-center border-t p-6 text-sm text-muted-foreground">Loading signed PDF preview…</div>;

  return <AgreementPdfViewer key={src} data={data} title={title} />;
}
