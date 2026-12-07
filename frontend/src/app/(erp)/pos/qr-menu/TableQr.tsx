import { QrCode } from "lucide-react";

/**
 * The printed code for one table. Drawing the QR image needs a QR encoder package
 * (`qrcode`), which is not installed yet; until then the card shows the link, which a
 * free QR generator can turn into a code.
 */
export function TableQr({ url, label }: { url: string; label: string }) {
  return (
    <div role="img" aria-label={label} className="flex size-40 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-line p-2">
      <QrCode className="size-8 text-ink-faint" aria-hidden="true" />
      <p className="break-all font-mono text-[9px] leading-tight text-ink-muted">{url}</p>
    </div>
  );
}
