const REQUIRED_HEADERS = ['name', 'selling_price', 'cost_price', 'quantity'];
const ALLOWED_HEADERS = new Set([
  ...REQUIRED_HEADERS,
  'description',
  'image_url',
  'sku',
  'category',
  'barcode',
  'min_stock',
]);
const HEADER_ALIASES = {
  image: 'image_url',
  sale_price: 'selling_price',
  sellingprice: 'selling_price',
  cost: 'cost_price',
  costprice: 'cost_price',
  minstock: 'min_stock',
};

function normalizeHeader(value) {
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return HEADER_ALIASES[normalized] || normalized;
}

export function parseProductCsv(source) {
  const input = source.replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        field += character;
      }
    } else if (afterQuote && character === ',') {
      record.push(field);
      field = '';
      afterQuote = false;
    } else if (afterQuote && (character === '\n' || character === '\r')) {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      record.push(field);
      if (record.some((value) => value.trim() !== '')) records.push(record);
      record = [];
      field = '';
      afterQuote = false;
    } else if (afterQuote && (character === ' ' || character === '\t')) {
      continue;
    } else if (afterQuote) {
      throw new Error('Unexpected text after a quoted CSV field.');
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === '"') {
      throw new Error('A quote appears in the middle of an unquoted CSV field.');
    } else if (character === ',') {
      record.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      record.push(field);
      if (record.some((value) => value.trim() !== '')) records.push(record);
      record = [];
      field = '';
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error('The CSV has an unclosed quoted field.');
  record.push(field);
  if (record.some((value) => value.trim() !== '')) records.push(record);
  if (records.length < 2) throw new Error('Add at least one product row beneath the CSV header.');

  const headers = records[0].map(normalizeHeader);
  const duplicateHeaders = headers.filter((header, index) => headers.indexOf(header) !== index);
  if (duplicateHeaders.length) throw new Error(`The CSV has duplicate "${duplicateHeaders[0]}" columns.`);

  const missingHeaders = REQUIRED_HEADERS.filter((header) => !headers.includes(header));
  if (missingHeaders.length) {
    throw new Error(`Required columns are missing: ${missingHeaders.join(', ')}.`);
  }

  const products = records.slice(1).map((values, index) => {
    const row = Object.fromEntries(headers.map((header, column) => [
      header,
      (values[column] || '').trim(),
    ]));
    const errors = [];
    const product = { name: row.name || '' };

    if (values.length > headers.length && values.slice(headers.length).some((value) => value.trim())) {
      errors.push('This row has more values than the header.');
    }
    if (product.name.length < 2) errors.push('Name must be at least 2 characters.');
    if (product.name.length > 160) errors.push('Name must be 160 characters or fewer.');

    for (const [header, key] of [['selling_price', 'sellingPrice'], ['cost_price', 'costPrice']]) {
      const value = row[header];
      const number = Number(value);
      if (value === '' || !Number.isFinite(number) || number < 0) {
        errors.push(`${header} must be a non-negative number.`);
      } else {
        product[key] = number;
      }
    }

    const quantity = Number(row.quantity);
    if (row.quantity === '' || !Number.isInteger(quantity) || quantity < 0) {
      errors.push('quantity must be a non-negative whole number.');
    } else {
      product.quantity = quantity;
    }

    for (const [header, key] of [['description', 'description'], ['sku', 'sku'], ['category', 'category'], ['barcode', 'barcode']]) {
      if (ALLOWED_HEADERS.has(header) && row[header]) product[key] = row[header];
    }

    if (row.min_stock !== undefined && row.min_stock !== '') {
      const minStock = Number(row.min_stock);
      if (!Number.isInteger(minStock) || minStock < 0) {
        errors.push('min_stock must be a non-negative whole number.');
      } else {
        product.minStock = minStock;
      }
    }

    if (row.image_url) {
      try {
        const image = new URL(row.image_url);
        if (!['http:', 'https:'].includes(image.protocol)) errors.push('image_url must use http or https.');
        else if (row.image_url.length > 2000) errors.push('image_url must be 2000 characters or fewer.');
        else product.image = row.image_url;
      } catch {
        errors.push('image_url must be a valid http or https URL.');
      }
    }

    return { rowNumber: index + 2, product, errors };
  });

  return products;
}

export const PRODUCT_CSV_TEMPLATE = [
  'name,description,selling_price,cost_price,quantity,image_url,sku,category,barcode,min_stock',
].join('\r\n');
