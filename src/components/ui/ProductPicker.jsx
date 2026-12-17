import { useMemo, useState } from 'react';
import { normalizePersianText } from '../../utils/persianText';
import './ProductPicker.css';

export default function ProductPicker({
  value,
  products = [],
  onQueryChange,
  onSelect,
  disabled = false,
  placeholder = 'جست‌وجوی نام یا کد کالا...',
  ariaLabel = 'جست‌وجوی کالا',
  renderMeta,
  isOptionDisabled,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const filteredProducts = useMemo(() => {
    const query = normalizePersianText(value || '');
    return products.filter((product) => (
      !query ||
      normalizePersianText(product.name || '').includes(query) ||
      normalizePersianText(product.code || '').includes(query)
    )).slice(0, 10);
  }, [products, value]);

  return (
    <div className="product-picker">
      <input
        type="search"
        value={value || ''}
        disabled={disabled}
        onChange={(event) => {
          onQueryChange(event.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        placeholder={placeholder}
        autoComplete="off"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
      />
      {isOpen && !disabled && (
        <div className="product-picker__options">
          {filteredProducts.length ? filteredProducts.map((product) => (
            <button
              type="button"
              className="product-picker__option"
              key={product.id}
              disabled={Boolean(isOptionDisabled?.(product))}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onSelect(product);
                setIsOpen(false);
              }}
            >
              <span className="product-picker__info">
                <strong>{product.name}</strong>
                <small>{product.code || 'بدون کد'}</small>
              </span>
              {renderMeta ? (
                <span className="product-picker__meta">{renderMeta(product)}</span>
              ) : null}
            </button>
          )) : (
            <div className="product-picker__empty">کالایی با این مشخصات پیدا نشد.</div>
          )}
        </div>
      )}
    </div>
  );
}
