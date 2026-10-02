import type { TextareaHTMLAttributes } from 'react';
import { CONTROL_CLASS } from './controlClass';

export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${CONTROL_CLASS} ${className}`} {...rest} />;
}
