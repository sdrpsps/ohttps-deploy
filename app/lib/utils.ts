import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }

export function formatDate(value: string | null) {
  if (!value) return "未同步";

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

export function daysUntil(value: string | null) {
  if (!value) return null;
  return Math.ceil((new Date(value).getTime() - Date.now()) / 86_400_000);
}

export function formatDateTime(value: string | null) {
  if (!value) return "-";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZone: "Asia/Shanghai",
    }).format(new Date(value));
  } catch {
    return String(value);
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for permissions or non-secure contexts
    }
  }

  try {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.top = "-999999px";
    textArea.style.left = "-999999px";
    textArea.setAttribute("aria-hidden", "true");
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand("copy");
    textArea.remove();
    return successful;
  } catch {
    return false;
  }
}

export async function copyAsyncToClipboard(
  loadText: () => Promise<string>,
): Promise<{ ok: boolean; text?: string }> {
  if (typeof window === "undefined") {
    return { ok: false };
  }

  let resolvedText: string | undefined;
  let loadFailed = false;
  let loadError: unknown;

  const textPromise = Promise.resolve().then(loadText).then(
    (value) => {
      resolvedText = value;
      return value;
    },
    (error) => {
      loadFailed = true;
      loadError = error;
      throw error;
    },
  );
  // Prevent unhandled rejection when clipboard.write catches or ignores the promise internally.
  textPromise.catch(() => undefined);

  if (typeof ClipboardItem !== "undefined" && navigator?.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        "text/plain": textPromise.then((value) => new Blob([value], { type: "text/plain" })),
      });
      await navigator.clipboard.write([item]);
      const text = resolvedText ?? (await textPromise);
      return { ok: true, text };
    } catch {
      if (loadFailed) {
        throw loadError;
      }
      // Fallback to copyToClipboard when Promise-based ClipboardItem write is unsupported or blocked.
    }
  }

  const text = await textPromise;
  const ok = await copyToClipboard(text);
  return { ok, text };
}
