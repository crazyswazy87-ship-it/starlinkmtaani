import { Modal } from "./Modal.tsx";
import { btnDanger, btnGhost, btnPrimary } from "./styles.ts";

interface Props {
  open: boolean; title: string; message: string; confirmLabel?: string | undefined;
  danger?: boolean | undefined; busy?: boolean | undefined; onConfirm: () => void; onCancel: () => void;
}
export function ConfirmDialog({ open, title, message, confirmLabel = "Confirm", danger, busy, onConfirm, onCancel }: Props) {
  return (
    <Modal open={open} title={title} onClose={onCancel}
      footer={<>
        <button className={btnGhost} onClick={onCancel}>Cancel</button>
        <button className={danger ? btnDanger : btnPrimary} disabled={!!busy} onClick={onConfirm}>{busy ? "Working…" : confirmLabel}</button>
      </>}>
      <p className="text-sm text-dim">{message}</p>
    </Modal>
  );
}
