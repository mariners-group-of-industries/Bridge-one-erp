/**
 * Optional direct WebSerial ESC/POS thermal printer bridge (Chrome/Edge desktop).
 * Lets cashiers pair a 80mm USB/Serial printer once and print slips silently without browser dialogs,
 * falling back to HTML preview/print automatically whenever no serial port is connected.
 */

interface SerialPortLike {
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

interface NavigatorSerialLike {
  serial?: {
    requestPort: () => Promise<SerialPortLike>;
  };
}

let activePort: SerialPortLike | null = null;

export function isSerialPrintSupported(): boolean {
  return typeof navigator !== "undefined" && !!(navigator as unknown as NavigatorSerialLike).serial;
}

export function isSerialPrinterConnected(): boolean {
  return Boolean(activePort && activePort.writable);
}

/** Prompts the user to select a serial/USB thermal printer port and opens it at 9600/115200 baud. */
export async function connectThermalPrinter(baudRate = 9600): Promise<boolean> {
  const nav = typeof navigator !== "undefined" ? (navigator as unknown as NavigatorSerialLike) : null;
  if (!nav?.serial) return false;
  try {
    const port = await nav.serial.requestPort();
    await port.open({ baudRate });
    activePort = port;
    return true;
  } catch {
    return false;
  }
}

export async function disconnectThermalPrinter(): Promise<void> {
  if (!activePort) return;
  try {
    await activePort.close();
  } catch {
    /* ignore close error */
  } finally {
    activePort = null;
  }
}

/** Sends plain ASCII lines + ESC/POS init + paper cut (+ optional cash drawer pulse) to the paired printer. */
export async function writeEscPosTicket(lines: string[], kickDrawer = false): Promise<boolean> {
  if (!activePort?.writable) return false;
  const writer = activePort.writable.getWriter();
  try {
    const encoder = new TextEncoder();
    const init = new Uint8Array([0x1b, 0x40]); // ESC @
    const body = encoder.encode(`${lines.join("\n")}\n\n\n`);
    const cut = new Uint8Array([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 (partial cut)
    const drawer = kickDrawer ? new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]) : new Uint8Array([]);
    const payload = new Uint8Array(init.length + body.length + cut.length + drawer.length);
    payload.set(init, 0);
    payload.set(body, init.length);
    payload.set(cut, init.length + body.length);
    payload.set(drawer, init.length + body.length + cut.length);
    await writer.write(payload);
    return true;
  } catch {
    activePort = null;
    return false;
  } finally {
    writer.releaseLock();
  }
}

/** Formats an 80mm 42-column padded left/right line for thermal printers. */
export function padCols(left: string, right: string, width = 42): string {
  const r = right.slice(0, width);
  const maxLeft = Math.max(1, width - r.length - 1);
  const l = left.slice(0, maxLeft);
  const spaces = Math.max(1, width - l.length - r.length);
  return `${l}${" ".repeat(spaces)}${r}`;
}
