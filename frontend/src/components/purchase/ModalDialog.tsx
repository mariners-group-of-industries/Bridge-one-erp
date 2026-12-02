"use client";

import React, { useEffect } from "react";
import { X } from "lucide-react";
import { ModuleLetterhead } from "@/components/ui/print-letterhead";

interface ModalDialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl" | "4xl" | "6xl";
}

export function ModalDialog({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = "2xl",
}: ModalDialogProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (isOpen) {
      document.body.style.overflow = "hidden";
      window.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const widthClass = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
    "2xl": "max-w-2xl",
    "4xl": "max-w-4xl",
    "6xl": "max-w-6xl",
  }[maxWidth];

  return (
    // data-print-modal: while a dialog is open, printing prints only its content (see globals.css).
    <div
      data-print-modal
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        data-print-sheet
        className={`bg-surface rounded-lg border border-line shadow-xl w-full ${widthClass} max-h-[90vh] flex flex-col overflow-hidden`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-line flex items-center justify-between gap-3 bg-canvas/70 shrink-0 print:hidden">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-ink tracking-tight">{title}</h3>
            {subtitle && <p className="text-[12px] text-ink-faint mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded text-ink-faint hover:text-ink-muted hover:bg-hover/60 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        <div data-print-body className="p-5 overflow-y-auto flex-1">
          {/* Printed dialogs (vouchers, cheques, documents) start with the company letterhead. */}
          <ModuleLetterhead title={title} />
          {children}
        </div>
      </div>
    </div>
  );
}
