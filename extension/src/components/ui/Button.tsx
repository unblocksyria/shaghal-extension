import React from 'react';

export type ButtonVariant = 'primary' | 'gold' | 'outline' | 'surface' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  icon?: React.ReactNode;
}

/** Looks, sizes, hover and press are the `.us-btn` classes in theme.css. */
export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'surface',
  size = 'md',
  fullWidth = false,
  icon,
  className,
  ...props
}) => (
  <button
    className={['us-btn', `us-btn-${variant}`, `us-btn-${size}`, fullWidth ? 'us-btn-block' : null, className]
      .filter(Boolean)
      .join(' ')}
    {...props}
  >
    {icon && <span style={{ display: 'inline-flex', alignItems: 'center' }}>{icon}</span>}
    {children}
  </button>
);
