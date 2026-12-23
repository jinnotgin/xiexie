import { ref, watch } from "vue";
import { useKeydown } from "./useKeydown";

/** Only the top sheet handles keys. A nested confirmation returns focus to its trigger. */
const stack: HTMLElement[] = [];

export function useModal(close: () => void) {
  const sheet = ref<HTMLElement>();
  watch(sheet, (el, _, onCleanup) => {
    if (!el) return;
    const previous = document.activeElement;
    stack.push(el);
    const initial = el.querySelector<HTMLElement>("[data-initial-focus]") ?? el;
    initial.focus({ preventScroll: true });
    onCleanup(() => {
      const top = stack.at(-1) === el;
      stack.splice(stack.indexOf(el), 1);
      if (top && previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    });
  }, { flush: "post" });

  useKeydown(e => {
    const el = sheet.value;
    if (!el || e.defaultPrevented || stack.at(-1) !== el) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...el.querySelectorAll<HTMLElement>("button:enabled, a[href]")].filter(item => item.getClientRects().length);
    const first = items[0], last = items.at(-1);
    const active = document.activeElement;
    if (active === el || !el.contains(active) || active === (e.shiftKey ? first : last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  });
  return sheet;
}
