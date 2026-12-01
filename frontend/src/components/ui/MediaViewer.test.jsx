import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MediaThumb } from './MediaViewer.jsx';

const video = { kind: 'video', imageUrl: 'https://t/a.jpg', videoUrl: 'https://v/a.mp4', previewUrl: 'https://fb.me/a' };

describe('visor de anuncios', () => {
  it('la miniatura abre el visor con el video y Esc lo cierra', async () => {
    render(<MediaThumb media={video} label="Barato" />);
    await userEvent.click(screen.getByRole('button', { name: 'Ver Barato' }));
    const dialog = screen.getByRole('dialog', { name: 'Barato' });
    expect(dialog.querySelector('video').getAttribute('src')).toBe('https://v/a.mp4');
    expect(screen.getByRole('link', { name: /Ver en Meta/ }).getAttribute('href')).toBe('https://fb.me/a');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('si el video no carga muestra la imagen grande', async () => {
    render(<MediaThumb media={video} label="Barato" />);
    await userEvent.click(screen.getByRole('button', { name: 'Ver Barato' }));
    fireEvent.error(screen.getByRole('dialog').querySelector('video'));
    expect(screen.getByRole('dialog').querySelector('video')).toBeNull();
    expect(screen.getByRole('img', { name: 'Barato' }).getAttribute('src')).toBe('https://t/a.jpg');
  });

  it('una foto sin link no muestra el botón de Meta; sin medios no hay botón', async () => {
    const { rerender } = render(<MediaThumb media={{ kind: 'image', imageUrl: 'https://t/b.jpg', videoUrl: null, previewUrl: null }} label="Foto" />);
    await userEvent.click(screen.getByRole('button', { name: 'Ver Foto' }));
    expect(screen.getByRole('img', { name: 'Foto' }).getAttribute('src')).toBe('https://t/b.jpg');
    expect(screen.queryByRole('link')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    rerender(<MediaThumb media={{ kind: 'image', imageUrl: null, videoUrl: null, previewUrl: null }} label="Nada" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
