import type { SelectHTMLAttributes } from 'react';
import { CONTROL_CLASS } from './controlClass';

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${CONTROL_CLASS} ${className}`} {...rest}>
      {children}
    </select>
  );
}
