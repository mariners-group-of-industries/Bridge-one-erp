"use client";

import { LETTERHEAD_PRINT_CSS, letterheadHtml, printWhenReady } from "@/components/ui/print-letterhead";
import type { HrDocument } from "../types";

/** On-screen preview of a letter or certificate. */
export function HrDocumentView({ doc }: { doc: HrDocument }) {
  return (
    <article className="mx-auto max-w-3xl space-y-4 rounded border border-line bg-surface p-6 text-sm leading-relaxed text-ink shadow-2xs sm:p-8">
      <div className="flex flex-wrap justify-between gap-2 text-xs text-ink-muted">
        <span>Ref: {doc.reference}</span>
        <span>Date: {doc.date}</span>
      </div>
      {doc.recipient.length > 0 && (
        <address className="not-italic">
          {doc.recipient.map((line, i) => (
            <div key={i} className={i === 0 ? "font-semibold" : ""}>
              {line}
            </div>
          ))}
        </address>
      )}
      <h3 className="text-center text-base font-bold underline underline-offset-4">{doc.subject}</h3>
      {doc.salutation && <p>{doc.salutation}</p>}
      {doc.paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {doc.tables.map((t) => (
        <table key={t.heading} className="w-full max-w-lg border-collapse text-xs">
          <caption className="mb-1 text-left text-xs font-semibold text-ink">{t.heading}</caption>
          <tbody>
            {t.rows.map(([k, v]) => (
              <tr key={k} className="border border-line">
                <th scope="row" className="w-1/2 bg-control/60 p-2 text-left font-medium">
                  {k}
                </th>
                <td className="p-2 tabular-nums">{v || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      <div className="pt-6">
        {doc.closing.map((line, i) => (
          <div key={i} className={line ? "" : "h-6"}>
            {line}
          </div>
        ))}
      </div>
    </article>
  );
}

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function docHtml(doc: HrDocument): string {
  const tables = doc.tables
    .map(
      (t) =>
        `<table class="kv"><caption>${esc(t.heading)}</caption><tbody>${t.rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v || "-")}</td></tr>`).join("")}</tbody></table>`,
    )
    .join("");
  return `<section class="doc">
    ${letterheadHtml(doc.title)}
    <div class="meta"><span>Ref: ${esc(doc.reference)}</span><span>Date: ${esc(doc.date)}</span></div>
    ${doc.recipient.length ? `<address>${doc.recipient.map((l, i) => (i === 0 ? `<b>${esc(l)}</b>` : esc(l))).join("<br>")}</address>` : ""}
    <h2>${esc(doc.subject)}</h2>
    ${doc.salutation ? `<p>${esc(doc.salutation)}</p>` : ""}
    ${doc.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}
    ${tables}
    <div class="closing">${doc.closing.map((l) => (l ? esc(l) : "&nbsp;")).join("<br>")}</div>
  </section>`;
}

/** Prints the documents on the company letterhead, one per page. Returns false if pop-ups are blocked. */
export function printHrDocuments(docs: HrDocument[], title: string): boolean {
  const win = window.open("", "_blank", "width=900,height=900");
  if (!win) return false;
  win.document.write(`<!doctype html><html><head><title>${esc(title)}</title><style>
    ${LETTERHEAD_PRINT_CSS}
    @page { size: A4 portrait; margin: 14mm; }
    body { font-family: Inter, Arial, sans-serif; font-size: 12px; color: #000; line-height: 1.55; }
    .doc { page-break-after: always; }
    .doc:last-child { page-break-after: auto; }
    .meta { display: flex; justify-content: space-between; margin: 8px 0 14px; }
    address { font-style: normal; margin-bottom: 12px; }
    h2 { text-align: center; font-size: 14px; text-decoration: underline; margin: 14px 0; }
    table.kv { border-collapse: collapse; width: 70%; margin: 10px 0; }
    table.kv caption { text-align: left; font-weight: 700; margin-bottom: 4px; }
    table.kv th, table.kv td { border: 1px solid #999; padding: 4px 6px; text-align: left; }
    table.kv th { background: #f1f4f8; width: 50%; font-weight: 600; }
    .closing { margin-top: 40px; }
  </style></head><body>${docs.map(docHtml).join("")}</body></html>`);
  win.document.close();
  printWhenReady(win);
  return true;
}
