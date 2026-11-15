const SELECTED_PRINTER_KEY = 'posimara-serial-printer';

function serialApi() {
  return navigator.serial;
}

function deviceKey(info) {
  return `${info.usbVendorId ?? ''}:${info.usbProductId ?? ''}`;
}

function deviceLabel(info, index) {
  const vendor = info.usbVendorId == null ? 'Serial device' : `USB ${info.usbVendorId.toString(16).padStart(4, '0')}`;
  const product = info.usbProductId == null ? '' : ` · ${info.usbProductId.toString(16).padStart(4, '0')}`;
  return `${vendor}${product} · Port ${index + 1}`;
}

export async function getSerialPrinterOptions() {
  const serial = serialApi();
  if (!serial) return [];

  const selectedKey = localStorage.getItem(SELECTED_PRINTER_KEY);
  const ports = await serial.getPorts();
  return ports.map((port, index) => {
    const info = port.getInfo();
    return {
      key: deviceKey(info),
      label: deviceLabel(info, index),
      port,
      selected: deviceKey(info) === selectedKey,
    };
  });
}

export async function pairSerialPrinter() {
  const serial = serialApi();
  if (!serial) {
    throw new Error('Direct serial printing is unavailable in this browser. Use the system print dialog instead.');
  }

  const port = await serial.requestPort();
  const info = port.getInfo();
  const key = deviceKey(info);
  await port.open({ baudRate: 9600 });
  await port.close();
  localStorage.setItem(SELECTED_PRINTER_KEY, key);
  return { key, label: deviceLabel(info, (await serial.getPorts()).indexOf(port)) };
}

export function selectSerialPrinter(key) {
  localStorage.setItem(SELECTED_PRINTER_KEY, key);
}

async function selectedSerialPort() {
  const serial = serialApi();
  if (!serial) throw new Error('Direct serial printing is unavailable in this browser.');

  const selectedKey = localStorage.getItem(SELECTED_PRINTER_KEY);
  if (!selectedKey) throw new Error('Pair a serial receipt printer before using direct printing.');

  const ports = await serial.getPorts();
  const port = ports.find((candidate) => deviceKey(candidate.getInfo()) === selectedKey);
  if (!port) throw new Error('The saved printer is no longer authorized. Pair it again in Hardware devices.');
  return port;
}

function printable(value) {
  return String(value ?? '').normalize('NFKD').replace(/[^\x20-\x7E]/g, '?');
}

function receiptText(receipt) {
  const lines = [
    '\x1b\x40',
    '\x1b\x61\x01',
    '\x1b\x45\x01',
    printable(receipt.business_name || 'POS.IMARA'),
    '\x1b\x45\x00',
    printable(receipt.address),
    printable(receipt.phone),
    '',
    'DIGITAL RECEIPT',
    `Receipt: ${printable(receipt.receipt_number)}`,
    `Order: ${printable(receipt.order_number)}`,
    printable(new Date(receipt.order_date).toLocaleString()),
    '--------------------------------',
    '\x1b\x61\x00',
    ...receipt.items.flatMap((item) => [
      `${printable(item.product_name || item.product_id)} x ${printable(item.quantity)}`,
      `${printable(receipt.currency)} ${Number(item.total).toFixed(2)}`,
    ]),
    '--------------------------------',
    `Subtotal: ${Number(receipt.subtotal).toFixed(2)}`,
    ...(Number(receipt.discount) > 0 ? [`Discount: -${Number(receipt.discount).toFixed(2)}`] : []),
    ...(receipt.show_tax ? [`Tax: ${Number(receipt.tax).toFixed(2)}`] : []),
    `TOTAL: ${Number(receipt.total).toFixed(2)}`,
    `Payment: ${printable(receipt.payment_method || '—')}`,
    '',
    printable(receipt.footer || 'Thank you for your purchase.'),
    '\n\n\n',
  ];
  return new TextEncoder().encode(`${lines.join('\n')}\x1d\x56\x01`);
}

export async function printReceiptOnSerial(receipt) {
  const port = await selectedSerialPort();
  await port.open({ baudRate: 9600 });
  try {
    if (!port.writable) throw new Error('The selected printer does not accept serial output.');
    const writer = port.writable.getWriter();
    try {
      await writer.write(receiptText(receipt));
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close();
  }
}

export async function printSerialTestPage() {
  const port = await selectedSerialPort();
  await port.open({ baudRate: 9600 });
  try {
    if (!port.writable) throw new Error('The selected printer does not accept serial output.');
    const writer = port.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode('\x1b\x40POS.IMARA PRINTER TEST\nSerial receipt printer is connected.\n\n\n\x1d\x56\x01'));
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close();
  }
}
