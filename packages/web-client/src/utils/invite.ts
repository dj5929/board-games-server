export const inviteLink = (code: string) => {
  const url = new URL(window.location.href);
  url.search = `?join=${code}`;
  return url.toString();
};

export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    console.error('Failed to copy', err);
    return false;
  }
};
