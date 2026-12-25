import { useEffect } from "react";

const QUESTION = "You have unsaved changes. Leave without saving them?";

/** Asks before leaving the page, whether by closing the tab or by following a link inside the app. */
export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      const opensElsewhere = event.metaKey || event.ctrlKey || event.shiftKey || link?.target === "_blank";
      const staysHere = link?.pathname === location.pathname;
      if (!link || opensElsewhere || staysHere || confirm(QUESTION)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    addEventListener("beforeunload", beforeUnload);
    // Capture, so this runs before Next.js handles the click.
    document.addEventListener("click", onClick, true);
    return () => {
      removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [unsaved]);
}
