import type { ReactNode } from 'react';

import { BottomSheet } from '@/ui/bottom-sheet';

/**
 * A panel that slides up over the current screen and keeps its state underneath, like the
 * simulator's calculator and question grid. Dragging it down, tapping outside it or the close
 * button closes it.
 */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} footer={footer}>
      {children}
    </BottomSheet>
  );
}
