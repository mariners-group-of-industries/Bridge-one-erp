// Multilayer Approval summary: every document type that goes through approval,
// grouped by module, with its pending / approved / rejected counts and the
// approval pipeline (Configuration › Approval Setup) configured for it.

export interface ApprovalStageLoad {
  stageNo: number;
  name: string;
  /** Documents currently waiting at this stage. */
  pending: number;
}

export interface ApprovalCategory {
  /** Stable id, e.g. "purchase-requisition". */
  id: string;
  module: string;
  label: string;
  /** Page where the documents are approved. */
  href: string;
  pending: number;
  approved: number;
  rejected: number;
  /** ISO date-time of the oldest pending document, or null. */
  oldestPendingAt: string | null;
  /** False when Approval Setup has no pipeline option for this document (approved by page permission only). */
  pipelineConfigurable: boolean;
  /** Approval pipeline set up for this feature, or null when none is. */
  pipeline: { id: string; name: string; stages: number; hasSuperApprover: boolean } | null;
  /** Per-stage queue, for documents that record their stages (Production Order). */
  stageLoad: ApprovalStageLoad[] | null;
}

export interface PendingDocument {
  id: string;
  categoryId: string;
  category: string;
  module: string;
  href: string;
  reference: string;
  createdAt: string;
}

export interface ApprovalSummary {
  generatedAt: string;
  categories: ApprovalCategory[];
  /** Oldest pending documents across every category the user may see. */
  oldestPending: PendingDocument[];
}

/** A file the approver can open to verify the document. */
export interface ApprovalDocumentFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  /** Opens the file (inline) through an authorised route. */
  url: string;
}

/** Everything an approver needs to check a document before deciding it. */
/** A journal voucher as one row of the Journal Voucher approval list. */
export interface ApprovalVoucherSummary {
  number: string;
  createdAt: string;
  transactionDate: string;
  officeId: string | null;
  officeName: string | null;
  /** "Bank Receive Voucher", "Cash Receive Voucher", "Journal Voucher" … */
  transType: string;
  narration: string | null;
  createdBy: string | null;
  debit: number;
  credit: number;
}

export interface ApprovalDocumentDetails {
  /** Journal vouchers: the list row (Trans. No., Office, Trans. Type …). */
  voucher?: ApprovalVoucherSummary;
  /** e.g. "Advance collection CR-1104261200001". */
  heading: string;
  fields: { label: string; value: string }[];
  /** Voucher lines (journal vouchers). */
  lines: { account: string; partner: string | null; narration: string | null; debit: number; credit: number }[];
  /** The document's approval stages, with who approved and when. */
  stages: { stageNo: number; name: string; status: string; approvers: string[]; actedBy: string | null; actedAt: string | null; comment: string | null }[];
  files: ApprovalDocumentFile[];
}

/** One pending document, as listed when a category is opened on the Multilayer Approval page. */
export interface PendingListDocument {
  id: string;
  reference: string;
  createdAt: string;
  /** Optimistic-lock token the module's approve endpoint expects, when it needs one. */
  version: string | null;
  /** Full details, for categories that provide them (journal vouchers, incl. advance collections). */
  details?: ApprovalDocumentDetails | null;
}

export interface PendingList {
  categoryId: string;
  documents: PendingListDocument[];
  /** True when more documents are pending than were listed. */
  truncated: boolean;
}

/** A document waiting for the signed-in user's decision. */
export interface ApprovalInboxItem {
  id: string;
  categoryId: string;
  category: string;
  module: string;
  /** Page where the document is approved. */
  href: string;
  reference: string;
  /** Approval stage it waits at (null without a pipeline). */
  stage: string | null;
  createdAt: string;
}

/** What the signed-in user can approve now, grouped by module in sidebar order. */
export interface ApprovalInbox {
  total: number;
  modules: { module: string; count: number; categories: { id: string; label: string; href: string; count: number }[] }[];
  /** Newest first. */
  items: ApprovalInboxItem[];
}
