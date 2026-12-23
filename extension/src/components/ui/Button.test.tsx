/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { Button } from './Button';

describe('the button', () => {
  it('can look disabled while staying in the tab order, so a reader hears why', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Button variant="primary" aria-disabled aria-describedby="why">
          Send
        </Button>
        <p id="why">Name the part you tried.</p>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Send' });
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-describedby')).toBe('why');
  });

  it('keeps its look when the caller adds a class of its own', () => {
    render(
      <Button variant="danger" size="sm" className="extra">
        Remove
      </Button>,
    );
    expect(screen.getByRole('button', { name: 'Remove' }).className).toBe('us-btn us-btn-danger us-btn-sm extra');
  });

  it('shows its icon before the label, and can take the whole row', () => {
    render(
      <Button icon={<svg data-testid="icon" />} fullWidth>
        Send
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button.classList.contains('us-btn-block')).toBe(true);
    expect(button.firstElementChild?.querySelector('[data-testid="icon"]')).not.toBeNull();
  });
});
