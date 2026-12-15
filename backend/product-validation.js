'use strict';

const MAX_PRODUCT_IMAGE_BYTES = 512 * 1024;
const MAX_PRODUCT_IMAGE_LENGTH = Math.ceil(MAX_PRODUCT_IMAGE_BYTES * 4 / 3) + 64;
const MAX_PRODUCT_IMAGES = 5;
const MAX_PRODUCT_IMAGES_TOTAL_BYTES = MAX_PRODUCT_IMAGES * MAX_PRODUCT_IMAGE_BYTES;

function isValidProductImage(value) {
  if (typeof value !== 'string' || value.length > MAX_PRODUCT_IMAGE_LENGTH) return false;
  if (!value.startsWith('data:')) {
    if (value.length > 2000) return false;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol)
        && Boolean(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  }

  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return false;
  return Buffer.from(match[2], 'base64').length <= MAX_PRODUCT_IMAGE_BYTES;
}

function isValidProductImages(images) {
  if (!Array.isArray(images) || images.length > MAX_PRODUCT_IMAGES
    || !images.every(isValidProductImage)) return false;
  const totalBytes = images.reduce((total, image) => {
    if (!image.startsWith('data:')) return total;
    const encoded = image.slice(image.indexOf(',') + 1);
    return total + Buffer.from(encoded, 'base64').length;
  }, 0);
  return totalBytes <= MAX_PRODUCT_IMAGES_TOTAL_BYTES;
}

function normalizeProductImages(image, images) {
  if (images !== undefined) return [...images];
  return typeof image === 'string' && image ? [image] : [];
}

function productImagesFromRow(product) {
  let images = [];
  try {
    const parsed = JSON.parse(product?.images_json || '[]');
    if (Array.isArray(parsed)) images = parsed.filter(isValidProductImage);
  } catch { /* Fall back to the legacy primary image column below. */ }
  if (!images.length && isValidProductImage(product?.image)) images = [product.image];
  return images;
}

function serializeProductImages(product, { includeDataUrls = true } = {}) {
  const { images_json: _imagesJson, ...safeProduct } = product;
  const images = productImagesFromRow(product).map((image) => (
    includeDataUrls || !image.startsWith('data:') ? image : ''
  ));
  const image = images[0] ?? '';
  return { ...safeProduct, image, images };
}

module.exports = {
  isValidProductImage,
  isValidProductImages,
  normalizeProductImages,
  productImagesFromRow,
  serializeProductImages,
  MAX_PRODUCT_IMAGE_BYTES,
  MAX_PRODUCT_IMAGES,
  MAX_PRODUCT_IMAGES_TOTAL_BYTES,
};
