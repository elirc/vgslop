import type { InputHTMLAttributes } from 'react';
import { CONTROL_CLASS } from './controlClass';

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${CONTROL_CLASS} ${className}`} {...rest} />;
}
