import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PortfolioPage from '../../app/portfolio/page';
import AboutPage from '../../app/about/page';

// Portfolio MINI: public registration is closed, so no public page may invite visitors to create an account, and every claim in the
// verification matrix of the case study must carry a verification level.
describe('Portfolio MINI public pages', () => {
  it.each([['/portfolio', PortfolioPage], ['/about', AboutPage]])('%s has no link to /register and no "create an account" call to action', (_p, Page) => {
    const { container } = render(<Page />);
    expect(container.querySelector('a[href="/register"]')).toBeNull();
    expect(container.textContent).not.toMatch(/založit účet|zaregistrujte se/i);
  });
  it('/portfolio: every integration row states at least one verification level and the page links back to /about and /privacy', () => {
    const { container } = render(<PortfolioPage />);
    const rows = container.querySelectorAll('#integrace tbody tr');
    expect(rows.length).toBeGreaterThan(8);
    rows.forEach((r) => expect(r.querySelectorAll('[data-level]').length).toBeGreaterThan(0));
    expect(container.querySelector('a[href="/about"]')).toBeTruthy();
    expect(container.querySelector('a[href="/privacy"]')).toBeTruthy();
    expect(container.textContent).toMatch(/omezený pilot/i);
  });
});
