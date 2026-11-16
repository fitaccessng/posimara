import { useState } from 'react';

export default function ProductImageField({ value, onChange }) {
  const [error, setError] = useState('');

  function chooseImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError('');
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 512 * 1024) {
      setError('Image must be 512 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setError('The selected image could not be read.');
        return;
      }
      onChange(reader.result);
    };
    reader.onerror = () => setError('The selected image could not be read.');
    reader.readAsDataURL(file);
  }

  return (
    <div className="wide">
      <label>Product image
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseImage} />
      </label>
      <span className="field-note">PNG, JPEG, or WebP · maximum 512 KB</span>
      {value && <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
        <img src={value} alt="Product preview" style={{ width: 76, height: 76, objectFit: 'cover', borderRadius: 6 }} />
        <button type="button" className="btn secondary" onClick={() => onChange('')}>Remove image</button>
      </div>}
      {error && <span className="field-note" role="alert">{error}</span>}
    </div>
  );
}
