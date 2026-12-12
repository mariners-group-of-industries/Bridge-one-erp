import { PosTerminal } from "@/components/icons/pos-terminal";
import type { NavLink, Workspace } from "@/lib/navigation/types";
import { paths } from "./paths";

export const posDashboard: NavLink = {
  label: "POS Dashboard",
  href: paths.dashboard,
  description: "Point of sale overview, counter sales, payment breakdown, and daily collection.",
  keywords: ["pos", "dashboard", "point of sale", "retail", "counter sales"],
};

export const posTerminal: NavLink = {
  label: "Terminal",
  href: paths.terminal,
  description: "Sell at a counter: pick items, take payment, print the receipt. Stock leaves the counter warehouse.",
  keywords: ["pos terminal", "counter", "sell", "cash sale", "checkout", "receipt"],
};

export const posSetup: NavLink = {
  label: "Setup",
  href: paths.setup,
  description: "Discount & offer, counter setup, sales setup, point redeem OTP, and floor & table setup.",
  keywords: ["pos setup", "discount", "offer", "counter setup", "sales setup", "point redeem", "floor", "table"],
};

export const posReports: NavLink = {
  label: "Reports",
  href: paths.reports,
  description: "Inventory report, POS sales report, VAT report, discount report, data log report, and MIS report.",
  keywords: ["pos reports", "inventory report", "pos sales report", "vat report", "discount report", "data log", "mis report"],
};

export const posPurchaseReport: NavLink = {
  label: "POS Purchase Report",
  href: paths.purchaseReport,
  description: "Purchase orders, goods received and purchase returns of the outlets, per document or per item.",
  keywords: ["pos purchase report", "purchase order", "purchase received", "grn", "purchase return"],
};

export const posDeleteHistory: NavLink = {
  label: "Transaction Delete History",
  href: paths.deleteHistory,
  description: "Voided and deleted POS transactions: who deleted them, when and why.",
  keywords: ["transaction delete history", "void", "deleted sale", "delete reason"],
};

export const posSessions: NavLink = {
  label: "Cash Sessions",
  href: paths.sessions,
  description: "Counter shifts: opening cash, sales by payment method, expected vs counted cash, and the Z report.",
  keywords: ["cash session", "shift", "opening cash", "closing cash", "z report", "x report", "cash count", "variance"],
};

export const posOrders: NavLink = {
  label: "Running Orders",
  href: paths.orders,
  description: "Pay Later, dine-in and held orders from every counter, with their kitchen status; cancel an order.",
  keywords: ["running orders", "pay later", "open order", "dine in", "pick up", "delivery", "hold", "table order"],
};

export const posKitchen: NavLink = {
  label: "Kitchen Display",
  href: paths.kitchen,
  description: "Live kitchen tickets (KOT): queued, preparing and ready, for a kitchen screen.",
  keywords: ["kitchen", "kot", "kitchen display", "kds", "token", "queue", "preparing", "ready"],
};

export const posWaiter: NavLink = {
  label: "Waiter App",
  href: paths.waiter,
  description: "Take dine-in orders at the table on a phone: pick the table, add items, send to the kitchen, serve ready food.",
  keywords: ["waiter", "waiter app", "captain", "table order", "mobile order", "steward", "serve"],
};

export const posOwner: NavLink = {
  label: "Owner App",
  href: paths.owner,
  description: "The day on your phone: sales against yesterday and last week, cash at each counter, kitchen, best sellers and alerts.",
  keywords: ["owner", "owner app", "live sales", "today", "cash", "void alert", "discount alert", "mobile dashboard"],
};

export const posQrMenu: NavLink = {
  label: "QR Menu",
  href: paths.qrMenu,
  description: "A QR code on every table: guests see the menu on their phone and send orders; staff accept them into the kitchen.",
  keywords: ["qr", "qr menu", "qr code", "table qr", "guest order", "self order", "scan to order", "digital menu"],
};

export const posBookings: NavLink = {
  label: "Table Bookings",
  href: paths.bookings,
  description: "Table reservations of every counter: book a table, seat the party, cancel or mark a no-show.",
  keywords: ["booking", "bookings", "reservation", "reserve table", "table booking", "no show", "guests"],
};

export const posWorkspace: Workspace = {
  id: "pos",
  label: "POS",
  icon: PosTerminal,
  href: paths.dashboard,
  description: "Point of sale operations, counter & offer setup, dish recipes & food cost, and retail sales reporting.",
  status: "active",
  shortcuts: [posDashboard, posTerminal, posSetup, posReports],
  cards: [
    {
      label: "",
      links: [posDashboard, posTerminal, posOrders, posBookings, posKitchen, posWaiter, posQrMenu, posOwner, posSessions, posSetup, posReports, posPurchaseReport, posDeleteHistory],
    },
  ],
};
