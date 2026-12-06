"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";

export interface DialogProps {
  open: boolean;
  title?: string;
  description?: ReactNode;
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
  footer?: ReactNode;
  /** When set, the dialog body is a form and the footer's submit button triggers this. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** "2xl" fits wide entry forms (iBOS-style item grids). */
  size?: "md" | "lg" | "xl" | "2xl";
  className?: string;
  /** Extra classes for the title (e.g. a larger title on report-style dialogs). */
  titleClassName?: string;
}

/**
 * ERPNext-style modal built on the native <dialog> element: focus trapping,
 * Escape to close and inert background come from the browser.
 * Supports both props-based usage (<Dialog open title="..." onClose={...}>)
 * and composable compound subcomponents (<DialogContent>, <DialogHeader>, etc.).
 */
export function Dialog({
  open,
  title,
  description,
  onClose,
  onOpenChange,
  children,
  footer,
  onSubmit,
  size = "md",
  className,
  titleClassName,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const handleClose = () => {
    onClose?.();
    onOpenChange?.(false);
  };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else {
      if (dialog.open) dialog.close();
    }
    // Next.js keeps a page you navigate away from mounted but hidden (<Activity>).
    // A modal left open there would make the whole app inert, so close it when
    // effects clean up; it reopens if the page is shown again with `open` still set.
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  const isComposable = !title;

  const standardBody = (
    <>
      <div className="mb-4 flex items-center gap-3 border-b border-line bg-canvas px-5 py-3">
        <div className="flex flex-1 flex-col gap-0.5">
          {title && (
            <h2 id={titleId} className={cn("text-sm font-bold tracking-tight text-ink", titleClassName)}>
              {title}
            </h2>
          )}
          {description && <div className="text-[12px] text-ink-faint">{description}</div>}
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={handleClose}>
          <X className="size-4" />
        </Button>
      </div>
      <div className={cn("overflow-x-hidden overflow-y-auto px-5 pb-4", size === "xl" || size === "2xl" ? "max-h-[75vh]" : "max-h-[65vh]")}>
        {children}
      </div>
      {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-canvas px-5 py-3">{footer}</div>}
    </>
  );

  const composableBody = (
    <div className="relative max-h-[85vh] overflow-y-auto">
      <button
        type="button"
        onClick={handleClose}
        aria-label="Close"
        className="absolute top-4 right-4 z-10 rounded p-1.5 text-ink-muted transition-colors hover:bg-control hover:text-ink"
      >
        <X className="size-4" />
      </button>
      {children}
    </div>
  );

  const content = isComposable ? composableBody : standardBody;

  return (
    <dialog
      ref={ref}
      aria-labelledby={title ? titleId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      className={cn(
        // The body scrolls, not the <dialog> itself (avoids a second scrollbar).
        "m-auto w-[calc(100%-2rem)] overflow-hidden rounded-lg border border-line bg-surface p-0 text-ink shadow-dropdown backdrop:bg-slate-900/50",
        size === "2xl" ? "max-w-7xl" : size === "xl" ? "max-w-5xl" : size === "lg" ? "max-w-2xl" : "max-w-lg",
        className,
      )}
    >
      {open &&
        (onSubmit ? (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit(event);
            }}
          >
            {content}
          </form>
        ) : (
          content
        ))}
    </dialog>
  );
}

export function DialogContent({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return <div className={cn("p-6", className)}>{children}</div>;
}

export function DialogHeader({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return <div className={cn("mb-4 flex flex-col gap-1 pr-6", className)}>{children}</div>;
}

export function DialogTitle({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return <h2 className={cn("text-lg font-semibold text-ink leading-tight", className)}>{children}</h2>;
}

export function DialogDescription({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return <div className={cn("text-xs text-ink-muted leading-relaxed", className)}>{children}</div>;
}

export function DialogFooter({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return <div className={cn("mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3", className)}>{children}</div>;
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** Confirm button style: "danger" (default) for destructive actions, "accent" otherwise. */
  tone?: "danger" | "accent";
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Delete",
  busy,
  onConfirm,
  onClose,
  tone = "danger",
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={tone} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm text-ink-muted">{message}</div>
    </Dialog>
  );
}
