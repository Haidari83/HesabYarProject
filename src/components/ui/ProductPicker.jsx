import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  const inputRef = useRef(null);
  const [popupStyle, setPopupStyle] = useState(null);
  const filteredProducts = useMemo(() => {
    const query = normalizePersianText(value || '');
    return products.filter((product) => (
      !query ||
      normalizePersianText(product.name || '').includes(query) ||
      normalizePersianText(product.code || '').includes(query)
    )).slice(0, 10);
  }, [products, value]);

  useEffect(() => {
    if (!isOpen || disabled) return undefined;

    const updatePopupPosition = () => {
      const input = inputRef.current;
      if (!input) return;
      const rect = input.getBoundingClientRect();
      const gap = 5;
      const viewportPadding = 8;
      const spaceBelow = window.innerHeight - rect.bottom - viewportPadding - gap;
      const spaceAbove = rect.top - viewportPadding - gap;
      const openAbove = spaceBelow < 190 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(110, Math.min(280, (openAbove ? spaceAbove : spaceBelow)));
      setPopupStyle({
        position: 'fixed',
        left: Math.max(viewportPadding, rect.left),
        width: Math.min(rect.width, window.innerWidth - Math.max(viewportPadding, rect.left) - viewportPadding),
        top: openAbove ? Math.max(viewportPadding, rect.top - gap - maxHeight) : rect.bottom + gap,
        maxHeight,
        zIndex: 2000,
      });
    };

    updatePopupPosition();
    window.addEventListener('resize', updatePopupPosition);
    window.addEventListener('scroll', updatePopupPosition, true);
    return () => {
      window.removeEventListener('resize', updatePopupPosition);
      window.removeEventListener('scroll', updatePopupPosition, true);
    };
  }, [isOpen, disabled, filteredProducts.length]);

  return (
    <div className="product-picker">
      <input
        ref={inputRef}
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
      {isOpen && !disabled && popupStyle && typeof document !== 'undefined' && createPortal(
        <div className="product-picker__options" style={popupStyle} role="listbox">
          {filteredProducts.length ? filteredProducts.map((product) => (
            <button
              type="button"
              className="product-picker__option"
              key={product.id}
              role="option"
              aria-selected="false"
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
        </div>,
        document.body
      )}
    </div>
  );
}
