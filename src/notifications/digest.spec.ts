import { describe, expect, it } from 'vitest';
import { renderDigest } from './digest';

describe('renderDigest', () => {
  const day = {
    working: [{ start: 540, end: 1140 }],
    bookings: [
      { startMin: 600, customer: 'Bekzod T.', service: 'Soch + soqol' },
      { startMin: 690, customer: 'Sardor', service: 'Soch olish' },
    ],
    free: [{ start: 540, end: 600 }, { start: 650, end: 690 }, { start: 720, end: 730 }, { start: 840, end: 1140 }],
    fromMin: 510,
  };

  it('lists the day and the windows worth filling', () => {
    expect(renderDigest('uz', day)).toBe(
      "Bugungi jadval · 2 navbat\n10:00 Bekzod T. — Soch + soqol\n11:30 Sardor — Soch olish\n\nBo'sh: 09:00, 10:50, 14:00",
    );
  });

  it('speaks the barber language', () => {
    expect(renderDigest('ru', day).split('\n')[0]).toBe('План на сегодня · записей: 2');
    expect(renderDigest('en', { ...day, bookings: [] }).split('\n')[0]).toBe('No bookings today yet');
  });

  it('leaves out windows that already passed', () => {
    expect(renderDigest('uz', { ...day, fromMin: 700 })).toContain("Bo'sh: 14:00");
  });
});
