import { useId, type ReactNode } from "react";

interface FieldRenderProps { id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }
interface FieldProps {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: (p: FieldRenderProps) => ReactNode;
}

/** Label + control + hint/error, wired for screen readers. Usage: <Field label="x">{(p) => <input {...p} />}</Field> */
export function Field({ label, error, hint, children }: FieldProps) {
  const id = useId();
  const descId = error || hint ? `${id}-d` : undefined;
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1.5 block text-sm text-dim">{label}</label>
      {children({ id, "aria-invalid": !!error, "aria-describedby": descId })}
      {error ? <p id={descId} role="alert" className="mt-1 text-xs text-[var(--danger)]">{error}</p>
        : hint ? <p id={descId} className="mt-1 text-xs text-dim">{hint}</p> : null}
    </div>
  );
}
