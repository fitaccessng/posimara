'use strict';

const MAX_PRODUCT_IMAGE_BYTES = 512 * 1024;
const MAX_PRODUCT_IMAGE_LENGTH = Math.ceil(MAX_PRODUCT_IMAGE_BYTES * 4 / 3) + 64;

function isValidProductImage(value) {
  if (typeof value !== 'string' || value.length > MAX_PRODUCT_IMAGE_LENGTH) return false;
  if (!value.startsWith('data:')) return value.length <= 2000;

  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return false;
  return Buffer.from(match[2], 'base64').length <= MAX_PRODUCT_IMAGE_BYTES;
}

module.exports = { isValidProductImage, MAX_PRODUCT_IMAGE_BYTES };
