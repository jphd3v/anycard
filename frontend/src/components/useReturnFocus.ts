import { useEffect, useState } from "react";

/**
 * Gives focus back, on unmount, to the control that had it when the
 * component first rendered: the button that opened a dialog.
 */
export function useReturnFocus() {
  // Read while rendering, before the dialog opens and takes focus.
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  );
  useEffect(
    () => () => {
      if (opener?.isConnected) opener.focus();
    },
    [opener]
  );
}
