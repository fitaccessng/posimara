import { useState } from 'react';
import './product-image-field.css';

const MAX_IMAGES = 5;
const MAX_FILE_SIZE = 512 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function currentImages(value) {
  if (Array.isArray(value)) return value.filter((image) => typeof image === 'string' && image);
  return typeof value === 'string' && value ? [value] : [];
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(`${file.name} could not be read.`));
    };
    reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
}

function showUploadError(message) {
  window.dispatchEvent(new CustomEvent('posimara:feedback', {
    detail: { type: 'error', title: 'Image upload could not be completed', message },
  }));
}

export default function ProductImageField({ value, onChange }) {
  const [error, setError] = useState('');
  const images = currentImages(value);

  async function chooseImages(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    setError('');
    if (!files.length) return;

    if (images.length + files.length > MAX_IMAGES) {
      const message = `Choose up to ${MAX_IMAGES} images in total. Remove an image before adding more.`;
      setError(message);
      showUploadError(message);
      return;
    }

    const invalidFile = files.find((file) => !IMAGE_TYPES.includes(file.type) || file.size > MAX_FILE_SIZE);
    if (invalidFile) {
      const message = !IMAGE_TYPES.includes(invalidFile.type)
        ? `${invalidFile.name} is not a PNG, JPEG, or WebP image.`
        : `${invalidFile.name} is larger than 512 KB.`;
      setError(message);
      showUploadError(message);
      return;
    }

    try {
      const selectedImages = await Promise.all(files.map(readImage));
      onChange([...images, ...selectedImages]);
    } catch (cause) {
      const message = cause.message || 'The selected images could not be read.';
      setError(message);
      showUploadError(message);
    }
  }

  function removeImage(index) {
    onChange(images.filter((_, imageIndex) => imageIndex !== index));
  }

  return (
    <div className="wide product-image-field">
      <label>Product images
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={chooseImages} />
      </label>
      <span className="field-note">Add up to {MAX_IMAGES} PNG, JPEG, or WebP images · maximum 512 KB each. The first image is used as the catalogue cover.</span>
      {images.length > 0 && <div className="product-image-grid">
        {images.map((image, index) => (
          <figure className="product-image-preview" key={`${index}-${image.slice(0, 40)}`}>
            <img src={image} alt={`Product image ${index + 1}`} />
            <figcaption>{index === 0 ? 'Cover image' : `Image ${index + 1}`}</figcaption>
            <button type="button" className="btn secondary" onClick={() => removeImage(index)}>Remove</button>
          </figure>
        ))}
      </div>}
      {error && <span className="field-note product-image-error" role="alert">{error}</span>}
    </div>
  );
}
