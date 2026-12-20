export async function getUploadErrorMessage(
  response: Response
): Promise<string> {
  const fallback = `Upload failed (${response.status}${response.statusText ? ` ${response.statusText}` : ''})`;
  const text = (await response.text()).trim();
  if (!text) return fallback;

  let result: unknown;
  try {
    result = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof result === 'object' && result !== null && 'message' in result) {
    const message = result.message;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message)) {
      const messages = message.filter(
        (item): item is string => typeof item === 'string' && !!item.trim()
      );
      if (messages.length) return messages.join(', ');
    }
  }
  return fallback;
}
