'use client';

// Small image icon next to an order ID that opens a modal with the order's
// print proof (front, then back), straight from Osprey's public S3 bucket.
//
// Performance: nothing loads until the modal opens. The 8 KB "_thumbs" image
// is shown blurred as an instant placeholder while the full-size front
// (~1.2 MB, 2700px wide; the smallest readable version) loads. The back loads
// only after the front finishes or when the user switches to it.

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const S3_BASE = 'https://crm-customer-proofs.s3.us-east-2.amazonaws.com/';
const SIDES = [
  { key: 'front', label: 'Front', page: 1 },
  { key: 'back',  label: 'Back',  page: 2 },
];
const proofUrl = (id, page) => `${S3_BASE}${id}_pg${page}_rev.jpg`;
const thumbUrl = (id, page) => `${S3_BASE}${id}_pg${page}_rev_thumbs.jpg`;

function ImageIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </svg>
  );
}

export function ProofButton({ orderId }) {
  const [open, setOpen] = useState(false);
  if (!orderId) return null;
  return (
    <>
      <button
        type="button"
        onClick={e => { e.stopPropagation(); setOpen(true); }}
        title="View proof"
        aria-label={`View proof for order ${orderId}`}
        className="proof-btn"
        style={{
          background: 'none', border: 'none', padding: '0 2px', marginLeft: 5,
          cursor: 'pointer', color: 'var(--text-muted)', verticalAlign: 'middle',
          lineHeight: 0, opacity: 0.7,
        }}
        onMouseEnter={e => { e.currentTarget.style.opacity = 1; e.currentTarget.style.color = 'var(--accent)'; }}
        onMouseLeave={e => { e.currentTarget.style.opacity = 0.7; e.currentTarget.style.color = 'var(--text-muted)'; }}
      >
        <ImageIcon />
      </button>
      {open && createPortal(<ProofModal orderId={orderId} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

const tabBtn = (active) => ({
  padding: '5px 14px', fontSize: 13, cursor: 'pointer', border: 'none',
  background: active ? 'var(--accent)' : 'transparent',
  color: active ? '#fff' : 'var(--text-secondary)',
  fontWeight: active ? 600 : 400,
});

function ProofModal({ orderId, onClose }) {
  const [side, setSide] = useState('front');
  // Which sides have been requested (mounted). Back is added lazily.
  const [requested, setRequested] = useState({ front: true });
  // 'loading' | 'loaded' | 'error' per side.
  const [status, setStatus] = useState({ front: 'loading' });
  const [zoom, setZoom] = useState(false);

  const show = useCallback((key) => {
    setSide(key);
    setZoom(false);
    setRequested(r => r[key] ? r : { ...r, [key]: true });
    setStatus(s => s[key] ? s : { ...s, [key]: 'loading' });
  }, []);

  // Preload the back once the front is done, so flipping is instant.
  useEffect(() => {
    if (status.front === 'loaded' && !requested.back) {
      setRequested(r => ({ ...r, back: true }));
      setStatus(s => ({ ...s, back: s.back || 'loading' }));
    }
  }, [status.front, requested.back]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' || e.key === 'f') show('front');
      else if (e.key === 'ArrowRight' || e.key === 'b') show('back');
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, show]);

  const cur = status[side];
  const page = SIDES.find(s => s.key === side).page;

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 9999,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
        aria-label={`Proof for order ${orderId}`}
        style={{
          background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10,
          boxShadow: '0 8px 32px rgba(0,0,0,0.4)', display: 'flex', flexDirection: 'column',
          width: 'min(96vw, 1500px)', height: '94vh', overflow: 'hidden',
        }}>
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 14, padding: '10px 16px',
          borderBottom: '1px solid var(--border)',
        }}>
          <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)' }}>
            Proof · <span className="font-mono">{orderId}</span>
          </span>
          <div style={{ display: 'inline-flex', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden', background: 'var(--surface2)' }}>
            {SIDES.map(s => (
              <button key={s.key} type="button" onClick={() => show(s.key)} style={tabBtn(side === s.key)}>
                {s.label}{status[s.key] === 'error' ? ' ✕' : ''}
              </button>
            ))}
          </div>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {cur === 'loaded' ? (zoom ? 'Click image to fit' : 'Click image to zoom') : ''}
          </span>
          <div style={{ flex: 1 }} />
          <a href={`https://osprey.onebrand.io/orders/${orderId}`} target="_blank" rel="noopener noreferrer"
             style={{ fontSize: 12, color: 'var(--text-secondary)', textDecoration: 'underline', textDecorationStyle: 'dotted' }}>
            Open in Osprey ↗
          </a>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)"
            style={{
              background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 6,
              color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 16, lineHeight: 1,
              width: 30, height: 30,
            }}>×</button>
        </div>

        {/* Image area */}
        <div style={{
          position: 'relative', flex: 1, minHeight: 0, background: 'var(--surface2)',
          overflow: zoom ? 'auto' : 'hidden',
        }}>
          {SIDES.filter(s => requested[s.key]).map(s => {
            const visible = s.key === side;
            const st = status[s.key];
            return (
              <div key={s.key} style={{
                position: zoom && visible ? 'static' : 'absolute', inset: 0,
                display: !visible ? 'none' : zoom ? 'block' : 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {/* Tiny blurred placeholder while the full image loads */}
                {visible && st === 'loading' && (
                  <img src={thumbUrl(orderId, s.page)} alt="" aria-hidden="true"
                    onError={e => { e.currentTarget.style.display = 'none'; }}
                    style={{
                      position: 'absolute', inset: 12, width: 'calc(100% - 24px)', height: 'calc(100% - 24px)',
                      objectFit: 'contain', filter: 'blur(6px)', opacity: 0.6,
                    }} />
                )}
                {st !== 'error' && (
                  <img
                    src={proofUrl(orderId, s.page)}
                    alt={`${s.label} of proof for order ${orderId}`}
                    decoding="async"
                    onLoad={() => setStatus(x => ({ ...x, [s.key]: 'loaded' }))}
                    onError={() => setStatus(x => ({ ...x, [s.key]: 'error' }))}
                    onClick={() => st === 'loaded' && setZoom(z => !z)}
                    style={zoom && visible ? {
                      display: 'block', maxWidth: 'none', cursor: 'zoom-out',
                    } : {
                      position: 'relative', width: '100%', height: '100%', padding: 12,
                      boxSizing: 'border-box', objectFit: 'contain',
                      opacity: st === 'loaded' ? 1 : 0, transition: 'opacity 150ms',
                      cursor: 'zoom-in',
                    }} />
                )}
              </div>
            );
          })}

          {cur === 'loading' && (
            <div style={{
              position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
              background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6,
              padding: '6px 12px', fontSize: 12, color: 'var(--text-muted)', pointerEvents: 'none',
            }}>Loading {side}…</div>
          )}
          {cur === 'error' && (
            <div style={{
              position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--text-muted)',
            }}>
              <ImageIcon />
              <span style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
                No {side} proof found for order {orderId}
              </span>
              <span style={{ fontSize: 12 }}>
                {page === 2 && status.front === 'loaded'
                  ? 'This order may only have one page.'
                  : 'The proof may not have been uploaded to Osprey yet.'}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
