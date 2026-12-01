import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Play, X } from 'lucide-react';
import s from './MediaViewer.module.css';

// media: { kind: 'image' | 'video', imageUrl, videoUrl, previewUrl, linkLabel? }
// Visor grande: reproduce el video o muestra la foto; si el video no carga (las URL de Meta vencen) cae a la foto.
export function MediaViewer({ media, label, onClose }) {
  const [videoFailed, setVideoFailed] = useState(false);
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const showVideo = media.videoUrl && !videoFailed;
  return createPortal(
    <div className={s.root}>
      <div className={s.backdrop} onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={label} className={s.dialog}>
        <div className={s.head}>
          <strong className={s.title}>{label}</strong>
          <button ref={closeRef} type="button" className={s.close} onClick={onClose} aria-label="Cerrar"><X size={18} aria-hidden /></button>
        </div>
        <div className={s.stage}>
          {showVideo
            ? <video src={media.videoUrl} poster={media.imageUrl ?? undefined} controls autoPlay muted playsInline className={s.media} onError={() => setVideoFailed(true)} />
            : media.imageUrl && <img src={media.imageUrl} alt={label} className={s.media} />}
        </div>
        {media.previewUrl && (
          <a href={media.previewUrl} target="_blank" rel="noreferrer" className={s.link}>
            <ExternalLink size={14} aria-hidden /> {media.linkLabel ?? 'Ver en Meta'}
          </a>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Miniatura que abre el visor (con ícono de play si es video). Sin foto ni video, queda el recuadro vacío.
export function MediaThumb({ media, label, className = '' }) {
  const [open, setOpen] = useState(false);
  if (!media?.imageUrl && !media?.videoUrl) return <div className={`${s.thumb} ${s.empty} ${className}`} />;
  return (
    <>
      <button type="button" className={`${s.thumb} ${className}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }} aria-label={`Ver ${label}`}>
        {media.imageUrl ? <img src={media.imageUrl} alt="" /> : <span className={s.empty} />}
        {media.kind === 'video' && <span className={s.play}><Play size={14} aria-hidden /></span>}
      </button>
      {open && <MediaViewer media={media} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}
